import { once } from 'node:events';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { integrationEnabled, startInfrastructure } from './infra';
import type { ScheduledEmail } from '../types/db';

describe.skipIf(!integrationEnabled)('scheduler integration', () => {
  const cleanup: Array<() => Promise<unknown>> = [];
  let baseUrl: string;
  let cookie: string;
  let userId: string;

  beforeAll(async () => {
    await startInfrastructure(cleanup);
    const { pool } = await import('../db');
    cleanup.unshift(() => pool.end());
    const { redis } = await import('../config/redis');
    cleanup.unshift(async () => redis.disconnect());
    const { emailQueue } = await import('../queue/email.queue');
    cleanup.unshift(async () => {
      const client = await emailQueue.client;
      await emailQueue.close();
      client.disconnect();
    });
    const { runMigrations } = await import('../db/migrate');
    await runMigrations();
    const { AuthService } = await import('../services/auth.service');
    const user = await AuthService.upsertGoogleUser({
      sub: 'scheduler-test-user', name: 'Test User', email: 'scheduler@example.test',
    });
    userId = user.id;
    cookie = `reachinbox_token=${AuthService.generateSessionToken(user)}`;
    const { createApp } = await import('../app');
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cleanup.unshift(() => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }));
  }, 120_000);

  afterAll(async () => {
    const errors: unknown[] = [];
    for (const dispose of cleanup) {
      try {
        await dispose();
      } catch (error) {
        errors.push(error);
      }
    }
    vi.unstubAllEnvs();
    if (errors.length) throw new AggregateError(errors, 'Integration cleanup failed');
  }, 30_000);

  it('reports that the database and Redis are connected and exposes queue metrics', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ db: 'connected', redis: 'connected' });
    const scrape = await fetch(`${baseUrl}/metrics`);
    expect(scrape.status).toBe(200);
    expect(scrape.headers.get('content-type')).toContain('text/plain');
    const report = await scrape.text();
    expect(report).toContain('reach_queue_depth{state="delayed"} 0');
    expect(report).toContain('reach_emails_scheduled_total 0');
    expect(report).toContain('reach_smtp_send_duration_seconds_count 0');
  });

  const schedule = (overrides: Record<string, unknown> = {}) => fetch(`${baseUrl}/api/schedules`, {
    method: 'POST',
    headers: { cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipients: ['one@example.test', 'two@example.test'],
      subject: 'Integration test',
      body: '<p>Scheduled test message</p>',
      ...overrides,
    }),
  });

  async function scheduledRows(campaignId: string) {
    const { query } = await import('../db');
    return (await query<ScheduledEmail>(
      'SELECT * FROM scheduled_emails WHERE campaign_id = $1 ORDER BY scheduled_at, recipient_email',
      [campaignId],
    )).rows;
  }

  it('persists a campaign and adds one delayed job per recipient', async () => {
    const { randomUUID } = await import('node:crypto');
    const { emailQueue } = await import('../queue/email.queue');
    const { query } = await import('../db');
    const startAt = new Date(Date.now() + 60_000);
    const requestId = randomUUID();
    const response = await schedule({ startAt, delayMs: 1000, requestId });
    expect(response.status).toBe(201);
    const { campaignId, scheduledCount } = await response.json();
    expect(scheduledCount).toBe(2);
    expect((await query('SELECT user_id FROM campaigns WHERE id = $1', [campaignId])).rows)
      .toEqual([{ user_id: userId }]);
    const rows = await scheduledRows(campaignId);
    expect(rows.map((row) => row.recipient_email)).toEqual(['one@example.test', 'two@example.test']);
    for (const [index, row] of rows.entries()) {
      const job = await emailQueue.getJob(row.id);
      expect(row.bull_job_id).toBe(row.id);
      expect(row.scheduled_at.getTime()).toBe(startAt.getTime() + index * 1000);
      expect(await job?.getState()).toBe('delayed');
      expect(job!.timestamp + job!.delay).toBeCloseTo(row.scheduled_at.getTime(), -2);
    }
    const retry = await schedule({ startAt, delayMs: 1000, requestId });
    expect(await retry.json()).toMatchObject({ campaignId, scheduledCount: 2 });
  });

  it('recovers missing Redis jobs and preserves campaign limits', async () => {
    const { emailQueue } = await import('../queue/email.queue');
    const { ScheduleService } = await import('../services/schedule.service');
    const response = await schedule({ startAt: new Date(Date.now() + 60_000), delayMs: 300, hourlyLimit: 4 });
    expect(response.status).toBe(201);
    const rows = await scheduledRows((await response.json()).campaignId);
    for (const row of rows) await (await emailQueue.getJob(row.id))!.remove();
    expect(await ScheduleService.reconcileOrphanedJobs()).toBe(rows.length);
    for (const row of rows) {
      const job = await emailQueue.getJob(row.id);
      expect(job?.data).toMatchObject({ scheduledEmailId: row.id, delayMs: 300, hourlyLimit: 4 });
    }
    expect(await ScheduleService.reconcileOrphanedJobs()).toBe(0);
  });

  it('sends only once when the same email job is processed twice', async () => {
    const { emailQueue, enqueueEmailJob } = await import('../queue/email.queue');
    const { SmtpService } = await import('../services/smtp.service');
    const { startEmailWorker, stopEmailWorker } = await import('../worker/email.worker');
    const smtp = vi.spyOn(SmtpService, 'sendEmail').mockResolvedValue({
      messageId: 'test', previewUrl: null, response: '250 Accepted',
    });
    try {
      const response = await schedule({ recipients: ['duplicate@example.test'], delayMs: 1 });
      const { campaignId } = await response.json();
      const [row] = await scheduledRows(campaignId);
      const job = (await emailQueue.getJob(row.id))!;
      startEmailWorker();
      await vi.waitFor(async () => expect(await job.getState()).toBe('completed'));
      await job.remove();
      const duplicate = await enqueueEmailJob(job.data, 0);
      await vi.waitFor(async () => expect(await duplicate.getState()).toBe('completed'));
      expect(smtp).toHaveBeenCalledTimes(1);
      expect(await scheduledRows(campaignId)).toMatchObject([{ status: 'sent', attempts: 1 }]);
    } finally {
      await stopEmailWorker();
      smtp.mockRestore();
    }
  });

  it('does not resend an email whose worker died during the SMTP send', async () => {
    const { emailQueue, enqueueEmailJob } = await import('../queue/email.queue');
    const { SmtpService } = await import('../services/smtp.service');
    const { query } = await import('../db');
    const { startEmailWorker, stopEmailWorker, UNCERTAIN_DELIVERY_REASON } = await import('../worker/email.worker');
    const smtp = vi.spyOn(SmtpService, 'sendEmail').mockResolvedValue({
      messageId: 'test', previewUrl: null, response: '250 Accepted',
    });
    try {
      const response = await schedule({
        recipients: ['interrupted@example.test'], startAt: new Date(Date.now() + 60_000), delayMs: 1,
      });
      const { campaignId } = await response.json();
      const [row] = await scheduledRows(campaignId);
      const job = (await emailQueue.getJob(row.id))!;
      const data = job.data;
      await job.remove();
      // State left behind by a worker killed between the SMTP call and the DB update.
      await query(
        "UPDATE scheduled_emails SET status = 'processing', attempts = 1, send_started_at = NOW() WHERE id = $1",
        [row.id],
      );
      const redelivered = await enqueueEmailJob(data, 0);
      startEmailWorker();
      await vi.waitFor(async () => expect(await redelivered.getState()).toBe('completed'));
      expect(smtp).not.toHaveBeenCalled();
      expect(await scheduledRows(campaignId)).toMatchObject([
        { status: 'failed', failure_reason: UNCERTAIN_DELIVERY_REASON },
      ]);
      expect((await query('SELECT status FROM campaigns WHERE id = $1', [campaignId])).rows)
        .toEqual([{ status: 'completed' }]);
    } finally {
      await stopEmailWorker();
      smtp.mockRestore();
    }
  });

  it('gives each added sender its own inbox and rejects duplicate sender emails', async () => {
    const nodemailer = (await import('nodemailer')).default;
    const { config } = await import('../config/env');
    const { query } = await import('../db');
    const previousHost = config.smtp.host;
    config.smtp.host = 'smtp.ethereal.email';
    let n = 0;
    const create = vi.spyOn(nodemailer, 'createTestAccount').mockImplementation(async () => {
      n += 1;
      return {
        user: `inbox-${n}@ethereal.email`, pass: `pass-${n}`,
        smtp: { host: 'smtp.ethereal.email', port: 587, secure: false },
        imap: { host: 'imap.ethereal.email', port: 993, secure: true },
        pop3: { host: 'pop3.ethereal.email', port: 995, secure: true },
        web: 'https://ethereal.email',
      } as any;
    });
    const addSender = (body: Record<string, unknown>) => fetch(`${baseUrl}/api/senders`, {
      method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    try {
      const sales = await addSender({ displayName: 'Sales', email: 'Sales@Example.test' });
      const support = await addSender({ displayName: 'Support', email: 'support@example.test' });
      expect(sales.status).toBe(201);
      expect(support.status).toBe(201);
      expect((await sales.json()).sender).toMatchObject({ email: 'sales@example.test', own_inbox: true });
      const stored = (await query(
        "SELECT email, smtp_user FROM senders WHERE email IN ('sales@example.test', 'support@example.test') ORDER BY email",
      )).rows;
      expect(stored).toEqual([
        { email: 'sales@example.test', smtp_user: 'inbox-1@ethereal.email' },
        { email: 'support@example.test', smtp_user: 'inbox-2@ethereal.email' },
      ]);
      expect((await addSender({ displayName: 'Again', email: 'sales@example.test' })).status).toBe(409);
      expect((await addSender({ displayName: 'Half', email: 'half@example.test', smtpUser: 'only-user' })).status)
        .toBe(400);
      const list = await (await fetch(`${baseUrl}/api/senders`, { headers: { cookie } })).json();
      const listed = list.senders.filter((s: any) => s.email.endsWith('@example.test') && s.own_inbox);
      expect(listed.map((s: any) => s.email)).toEqual(expect.arrayContaining(['sales@example.test', 'support@example.test']));
      expect(JSON.stringify(list)).not.toContain('pass-1');
    } finally {
      config.smtp.host = previousHost;
      create.mockRestore();
    }
  });

  it('requires a valid session cookie on a protected route', async () => {
    const me = `${baseUrl}/api/auth/me`;
    expect((await fetch(me)).status).toBe(401);
    expect((await fetch(me, { headers: { cookie: 'reachinbox_token=invalid' } })).status).toBe(401);
    expect(await (await fetch(me, { headers: { cookie } })).json()).toMatchObject({ user: { id: userId } });
  });

  it('upserts a Google account and issues a session cookie', async () => {
    const request = globalThis.fetch;
    let name = 'OAuth Test';
    const google = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (input === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'test-token' });
      if (input === 'https://www.googleapis.com/oauth2/v3/userinfo') {
        return Response.json({ sub: 'oauth-test', name, email: 'oauth@example.test' });
      }
      throw new Error('Unexpected OAuth request');
    });
    try {
      const callback = `${baseUrl}/api/auth/google/callback?code=test-code`;
      const first = await request(callback, { redirect: 'manual' });
      expect(first.status).toBe(302);
      expect(first.headers.get('location')).toMatch(/\/dashboard$/);
      expect(first.headers.get('set-cookie')).toMatch(/^reachinbox_token=.*HttpOnly/i);
      name = 'Updated OAuth Test';
      expect((await request(callback, { redirect: 'manual' })).status).toBe(302);
      const { query } = await import('../db');
      expect((await query("SELECT name FROM users WHERE google_subject = 'oauth-test'")).rows)
        .toEqual([{ name }]);
      expect(google).toHaveBeenCalledTimes(4);
    } finally {
      google.mockRestore();
    }
  });

  it.each([
    [{ recipients: 'Email,Name\ninvalid,Test' }, /no valid recipient/i],
    [{ startAt: '2000-01-01T00:00:00Z' }, /valid future date/i],
    [{ delayMs: 0 }, /greater than zero/i],
  ])('rejects invalid schedule values %#', async (overrides, message) => {
    const response = await schedule(overrides);
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(message);
  });

  it.each([[5, 8], [6, 20]])('enforces a quota of %i across %i queued sends', async (limit, total) => {
    const { query } = await import('../db');
    const { emailQueue } = await import('../queue/email.queue');
    const { SmtpService } = await import('../services/smtp.service');
    const { config } = await import('../config/env');
    const { startEmailWorker, stopEmailWorker } = await import('../worker/email.worker');
    const { rows: [sender] } = await query(`
      INSERT INTO senders (display_name, email, smtp_host, smtp_port, smtp_user, smtp_pass)
      SELECT 'Rate test', $1, smtp_host, smtp_port, smtp_user, smtp_pass
      FROM senders WHERE is_default RETURNING id
    `, [`rate-${total}@example.test`]);
    const smtp = vi.spyOn(SmtpService, 'sendEmail').mockResolvedValue({
      messageId: 'test', previewUrl: null, response: '250 Accepted',
    });
    const previousConcurrency = config.worker.concurrency;
    config.worker.concurrency = 20;
    try {
      const response = await schedule({
        senderId: sender.id, delayMs: 1, hourlyLimit: limit,
        recipients: Array.from({ length: total }, (_, index) => `rate-${index}@example.test`),
      });
      expect(response.status).toBe(201);
      const { campaignId } = await response.json();
      startEmailWorker();
      await vi.waitFor(async () => {
        const rows = await scheduledRows(campaignId);
        expect(rows.filter((row) => row.status === 'sent')).toHaveLength(limit);
        const queued = rows.filter((row) => row.status === 'scheduled');
        expect(queued).toHaveLength(total - limit);
        for (const row of queued) {
          const job = (await emailQueue.getJob(row.id))!;
          expect(await job.getState()).toBe('delayed');
          expect(job.delay).toBeGreaterThan(1000);
        }
      }, { timeout: 5000 });
      expect(smtp).toHaveBeenCalledTimes(limit);
      expect((await emailQueue.getFailed()).filter((job) => job.data.campaignId === campaignId)).toHaveLength(0);
    } finally {
      await stopEmailWorker();
      smtp.mockRestore();
      config.worker.concurrency = previousConcurrency;
    }
  });

  it('atomically reserves quota and spacing across parallel Redis Lua calls', async () => {
    const { RateLimitService } = await import('../services/rate-limit.service');
    const { redis } = await import('../config/redis');
    const { randomUUID } = await import('node:crypto');
    const senderId = randomUUID();
    const start = Date.now();
    const results = await Promise.all(Array.from({ length: 20 }, () =>
      RateLimitService.acquireSendSlot(senderId, 6, 20),
    ));
    expect(results.filter((result) => result.allowed).map((result) => result.currentHourCount).sort())
      .toEqual([1, 2, 3, 4, 5, 6]);
    expect(results.filter((result) => result.reason === 'HOURLY_LIMIT_REACHED')).toHaveLength(14);
    const usage = await RateLimitService.getUsage(senderId);
    expect(usage.currentHourCount).toBe(6);
    expect(usage.lastSendAt).toBeGreaterThanOrEqual(start + 100);
    expect(await redis.info('commandstats')).toMatch(/cmdstat_evalsha:calls=[1-9]/);
  });

  it('keeps email views and the queue in sync when a user archives or trashes a recipient', async () => {
    const { emailQueue } = await import('../queue/email.queue');
    const response = await schedule({
      recipients: ['lifecycle@example.test'], startAt: new Date(Date.now() + 60_000),
    });
    const [row] = await scheduledRows((await response.json()).campaignId);
    const emails = (suffix: string, method = 'GET', body?: unknown) =>
      fetch(`${baseUrl}/api/emails/${suffix}`, {
        method, headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
    expect(await (await emails('scheduled?search=lifecycle&status=scheduled&sort=asc')).json())
      .toMatchObject({ data: [{ id: row.id }] });
    expect((await emails('sent?search=lifecycle&status=sent&sort=desc')).status).toBe(200);
    expect((await emails('counts')).status).toBe(200);
    expect((await emails(row.id)).status).toBe(200);
    expect(await (await emails('by-ids', 'POST', { ids: [row.id] })).json())
      .toMatchObject({ data: [{ id: row.id }] });
    expect((await emails(`${row.id}/archive`, 'PATCH')).ok).toBe(true);
    expect(await (await emails('archived?search=lifecycle&sort=asc')).json())
      .toMatchObject({ data: [{ id: row.id }] });
    expect((await emails(`${row.id}/unarchive`, 'PATCH')).ok).toBe(true);
    expect((await emails(row.id, 'DELETE')).ok).toBe(true);
    expect(await emailQueue.getJob(row.id)).toBeUndefined();
    expect(await (await emails('trash?search=lifecycle&sort=desc')).json())
      .toMatchObject({ data: [{ id: row.id }] });
    expect((await emails(`${row.id}/restore`, 'PATCH')).ok).toBe(true);
    expect(await scheduledRows(row.campaign_id)).toMatchObject([{ status: 'cancelled', is_deleted: false }]);
    expect((await emails(row.id, 'DELETE')).ok).toBe(true);
    expect((await emails(`${row.id}/permanent`, 'DELETE')).ok).toBe(true);
    expect((await emails(row.id)).status).toBe(404);
  });

  async function withMockedTransport(sendMail: ReturnType<typeof vi.fn>, run: () => Promise<void>) {
    const { SmtpService } = await import('../services/smtp.service');
    const { startEmailWorker, stopEmailWorker } = await import('../worker/email.worker');
    const { default: nodemailer } = await import('nodemailer');
    const transport = vi.spyOn(SmtpService, 'getTransporter').mockResolvedValue({
      transporter: { sendMail } as unknown as ReturnType<typeof nodemailer.createTransport>,
      fromAddress: 'sender@example.test',
    });
    startEmailWorker();
    try {
      await run();
    } finally {
      await stopEmailWorker();
      transport.mockRestore();
    }
  }

  it('keeps a transient SMTP error scheduled for a backoff retry', async () => {
    const { emailQueue } = await import('../queue/email.queue');
    const sendMail = vi.fn().mockRejectedValue(new Error('ETIMEDOUT'));
    await withMockedTransport(sendMail, async () => {
      const response = await schedule({ recipients: ['transient@example.test'], delayMs: 1 });
      const [row] = await scheduledRows((await response.json()).campaignId);
      await vi.waitFor(async () => {
        expect(await scheduledRows(row.campaign_id)).toMatchObject([
          { status: 'scheduled', attempts: 1, failure_reason: 'ETIMEDOUT' },
        ]);
        const job = await emailQueue.getJob(row.id);
        expect(await job?.getState()).toBe('delayed');
        expect(job?.opts.attempts).toBe(5);
      });
      expect(sendMail).toHaveBeenCalledOnce();
      await (await emailQueue.getJob(row.id))?.remove();
    });
  });

  it('fails a permanent SMTP rejection at once and sends it after a manual retry', async () => {
    const { emailQueue } = await import('../queue/email.queue');
    const rejection = Object.assign(new Error('550 Mailbox unavailable'), { responseCode: 550 });
    const sendMail = vi.fn().mockRejectedValueOnce(rejection).mockResolvedValue({ messageId: '<retry@example.test>' });
    await withMockedTransport(sendMail, async () => {
      const response = await schedule({ recipients: ['reject@example.test'], delayMs: 1 });
      const [row] = await scheduledRows((await response.json()).campaignId);
      await vi.waitFor(async () => {
        expect(await scheduledRows(row.campaign_id)).toMatchObject([
          { status: 'failed', attempts: 1, failure_reason: '550 Mailbox unavailable' },
        ]);
        expect(await (await emailQueue.getJob(row.id))?.getState()).toBe('failed');
      });
      const failed = await fetch(`${baseUrl}/api/emails/sent?status=failed&search=reject`, { headers: { cookie } });
      expect(await failed.json()).toMatchObject({ data: [{ id: row.id, status: 'failed' }] });

      const retry = (id: string) => fetch(`${baseUrl}/api/emails/${id}/retry`, { method: 'POST', headers: { cookie } });
      expect((await retry(row.id)).status).toBe(200);
      await vi.waitFor(async () => {
        expect(await scheduledRows(row.campaign_id)).toMatchObject([
          { status: 'sent', attempts: 2, failure_reason: null },
        ]);
      });
      expect(sendMail).toHaveBeenCalledTimes(2);
      expect((await retry(row.id)).status).toBe(404);
    });
  });

  it('classifies SMTP 5xx and envelope errors as permanent', async () => {
    const { isPermanentSendError } = await import('../worker/email.worker');
    expect(isPermanentSendError({ responseCode: 550 })).toBe(true);
    expect(isPermanentSendError({ code: 'EENVELOPE' })).toBe(true);
    expect(isPermanentSendError({ responseCode: 421 })).toBe(false);
    expect(isPermanentSendError(new Error('Connection reset'))).toBe(false);
  });
});
