// BullMQ consumer that actually sends each scheduled email. Each job is
// processed idempotently by re-checking the DB row's status before sending
// (so a retried or duplicated job never double-sends). send_started_at is
// stamped just before the SMTP call: if a worker dies mid-send and BullMQ
// hands the stalled job to another worker, the row is marked "delivery
// uncertain" instead of being sent again (at-most-once). It also respects the
// sender's rate limit/delay by rescheduling into the next hour window when
// the hourly cap is hit, and updates both the email row and its parent
// campaign's status after each send attempt.

import { Worker, Job, DelayedError, UnrecoverableError } from 'bullmq';
import { createRedisConnection } from '../config/redis';
import { EMAIL_QUEUE_NAME } from '../queue/email.queue';
import { config } from '../config/env';
import { query } from '../db';
import { EmailJobData, ScheduledEmail, Sender } from '../types/db';
import { SmtpService } from '../services/smtp.service';
import { RateLimitService } from '../services/rate-limit.service';
import { emailsFailed, emailsSent, rateLimitDeferrals, smtpLatency } from '../metrics';

/**
 * SMTP 5xx replies and envelope errors (for example an invalid address) will
 * not succeed on a later attempt, so they skip the retry schedule.
 */
export const isPermanentSendError = (err: any): boolean => {
  const code = Number(err?.responseCode);
  return err?.permanent === true || (code >= 500 && code < 600) || err?.code === 'EENVELOPE';
};

export const UNCERTAIN_DELIVERY_REASON =
  'Delivery uncertain: the worker stopped during the SMTP send. Not retried, to avoid a duplicate email.';

export class EmailWorker {
  private static workerInstance: Worker<EmailJobData> | null = null;
  private static connection: ReturnType<typeof createRedisConnection> | null = null;

  static startWorker(): Worker<EmailJobData> {
    if (this.workerInstance) {
      return this.workerInstance;
    }

    console.log(`[Email Worker] Starting worker with concurrency: ${config.worker.concurrency}...`);

    this.connection = createRedisConnection();
    this.workerInstance = new Worker<EmailJobData>(
      EMAIL_QUEUE_NAME,
      async (job: Job<EmailJobData>, token) => {
        return this.processJob(job, token);
      },
      {
        connection: this.connection,
        concurrency: config.worker.concurrency,
        drainDelay: config.worker.drainDelaySeconds,
        limiter: {
          max: 100,
          duration: 1000,
        },
      }
    );

    this.workerInstance.on('completed', (job: Job<EmailJobData>, result: any) => {
      console.log(`[Email Worker] Job ${job.id} completed. Result:`, result?.status || 'sent');
    });

    this.workerInstance.on('failed', (job: Job<EmailJobData> | undefined, err: Error) => {
      console.error(`[Email Worker] Job ${job?.id} failed:`, err.message);
    });

    this.workerInstance.on('error', (err: Error) => {
      console.error('[Email Worker Global Error]:', err.message);
    });

    return this.workerInstance;
  }

  static async stopWorker(): Promise<void> {
    if (this.workerInstance) {
      console.log('[Email Worker] Stopping worker...');
      try {
        await this.workerInstance.close();
      } finally {
        this.connection?.disconnect();
        this.connection = null;
        this.workerInstance = null;
      }
    }
  }

  /**
   * Main idempotent job processor
   */
  private static async processJob(job: Job<EmailJobData>, token?: string): Promise<any> {
    const {
      scheduledEmailId,
      campaignId,
      senderId,
      recipientEmail,
      subject,
      body,
      hourlyLimit = config.worker.defaultHourlyLimit,
      delayMs = config.worker.defaultDelayMs,
    } = job.data;

    // 1. Idempotency Check: Verify database state
    const dbEmailRes = await query<ScheduledEmail>(
      'SELECT id, status, attempts, is_deleted, send_started_at FROM scheduled_emails WHERE id = $1',
      [scheduledEmailId]
    );

    if (dbEmailRes.rows.length === 0) {
      console.warn(`[Email Worker] Job ${job.id} record not found in database. Skipping.`);
      return { status: 'skipped', reason: 'record_not_found' };
    }

    const emailRecord = dbEmailRes.rows[0];

    // Prevent duplicate sending if already sent
    if (emailRecord.status === 'sent') {
      console.log(`[Email Worker] Job ${job.id} already marked as 'sent'. Skipping duplicate.`);
      return { status: 'skipped', reason: 'already_sent' };
    }

    // Skip if deleted after being enqueued (best-effort job cancellation in
    // EmailService.softDeleteEmail can miss a job that was already 'active')
    if (emailRecord.is_deleted) {
      console.log(`[Email Worker] Job ${job.id} was deleted. Skipping send.`);
      if (emailRecord.status === 'scheduled' || emailRecord.status === 'processing') {
        await query(`UPDATE scheduled_emails SET status = 'cancelled' WHERE id = $1`, [scheduledEmailId]);
      }
      return { status: 'skipped', reason: 'deleted' };
    }

    // A previous attempt reached the SMTP call but never recorded the result:
    // the worker crashed mid-send. The message may already be delivered, so
    // flag it for review instead of risking a duplicate.
    if (emailRecord.status === 'processing' && emailRecord.send_started_at) {
      console.warn(`[Email Worker] Job ${job.id} was interrupted mid-send. Marking delivery uncertain.`);
      await query(
        `UPDATE scheduled_emails
         SET status = 'failed',
             failure_reason = $1,
             updated_at = NOW()
         WHERE id = $2`,
        [UNCERTAIN_DELIVERY_REASON, scheduledEmailId]
      );
      emailsFailed.inc();
      await this.checkAndUpdateCampaignCompletion(campaignId);
      return { status: 'skipped', reason: 'delivery_uncertain' };
    }

    // 2. Distributed Rate Limiting & Inter-Email Delay
    const effectiveSenderId = senderId || 'default';
    const slot = await RateLimitService.acquireSendSlot(effectiveSenderId, hourlyLimit, delayMs);

    if (!slot.allowed && slot.reason === 'HOURLY_LIMIT_REACHED') {
      const retryDelay = slot.retryAfterMs || 60000;
      console.log(
        `[Email Worker] Hourly limit reached for sender ${effectiveSenderId}. Rescheduling job ${job.id} for ${Math.round(retryDelay / 1000)}s later.`
      );

      await job.moveToDelayed(Date.now() + retryDelay, token);
      rateLimitDeferrals.inc();
      throw new DelayedError();
    }

    // 3. Update state to 'processing'
    await query(
      'UPDATE scheduled_emails SET status = $1, attempts = attempts + 1, updated_at = NOW() WHERE id = $2',
      ['processing', scheduledEmailId]
    );

    // 4. Retrieve sender configuration
    let sender: Sender | null = null;
    if (senderId) {
      const senderRes = await query<Sender>(
        'SELECT * FROM senders WHERE id = $1 LIMIT 1',
        [senderId]
      );
      if (senderRes.rows.length > 0) {
        sender = senderRes.rows[0];
      }
    }

    // 5. Send email via SMTP
    await query('UPDATE scheduled_emails SET send_started_at = NOW() WHERE id = $1', [scheduledEmailId]);
    try {
      const stopTimer = smtpLatency.startTimer();
      const sendResult = await SmtpService.sendEmail({
        sender,
        to: recipientEmail,
        subject,
        html: body,
        messageId: `<${scheduledEmailId}@reach-inbox>`,
      }).finally(() => stopTimer());

      // 6. Update state to 'sent'
      await query(
        `UPDATE scheduled_emails
         SET status = 'sent',
             sent_at = NOW(),
             ethereal_preview_url = $1,
             failure_reason = NULL,
             updated_at = NOW()
         WHERE id = $2`,
        [sendResult.previewUrl, scheduledEmailId]
      );
      emailsSent.inc();

      // Check if campaign is now completed
      await this.checkAndUpdateCampaignCompletion(campaignId);

      return {
        status: 'sent',
        messageId: sendResult.messageId,
        previewUrl: sendResult.previewUrl,
      };
    } catch (sendError: any) {
      console.error(`[Email Worker Send Error for ${recipientEmail}]:`, sendError.message);

      const permanent = isPermanentSendError(sendError);
      const retriesLeft = job.attemptsMade + 1 < (job.opts.attempts ?? 1);
      const terminal = permanent || !retriesLeft;
      const reason = sendError.message || 'SMTP sending failed';

      // A retryable error goes back to 'scheduled' with the last error kept;
      // only a permanent error or the final attempt lands in 'failed'.
      await query(
        `UPDATE scheduled_emails
         SET status = $1,
             failure_reason = $2,
             send_started_at = NULL,
             updated_at = NOW()
         WHERE id = $3`,
        [terminal ? 'failed' : 'scheduled', reason, scheduledEmailId]
      );
      if (terminal) emailsFailed.inc();

      await this.checkAndUpdateCampaignCompletion(campaignId);

      throw permanent ? new UnrecoverableError(reason) : sendError;
    }
  }

  /**
   * Updates campaign status when all recipient jobs are resolved
   */
  private static async checkAndUpdateCampaignCompletion(campaignId: string): Promise<void> {
    try {
      const pendingRes = await query(
        `SELECT COUNT(*) as count
         FROM scheduled_emails
         WHERE campaign_id = $1 AND status IN ('scheduled', 'processing')`,
        [campaignId]
      );

      if (parseInt(pendingRes.rows[0].count, 10) === 0) {
        await query(
          `UPDATE campaigns
           SET status = 'completed', updated_at = NOW()
           WHERE id = $1`,
          [campaignId]
        );
      }
    } catch (err: any) {
      console.warn('[Campaign Completion Update Warning]:', err.message);
    }
  }
}

export const startEmailWorker = () => EmailWorker.startWorker();
export const stopEmailWorker = () => EmailWorker.stopWorker();
