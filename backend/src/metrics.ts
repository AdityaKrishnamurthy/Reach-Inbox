import { createServer } from 'node:http';
import { Counter, Gauge, Histogram, Registry } from 'prom-client';
import { emailQueue } from './queue/email.queue';

const register = new Registry();

export const emailsScheduled = new Counter({
  name: 'reach_emails_scheduled_total', help: 'Recipient rows persisted', registers: [register],
});
export const emailsSent = new Counter({
  name: 'reach_emails_sent_total', help: 'Recipient rows marked sent', registers: [register],
});
export const emailsFailed = new Counter({
  name: 'reach_emails_failed_total', help: 'Permanent rejections and exhausted retries', registers: [register],
});
export const rateLimitDeferrals = new Counter({
  name: 'reach_rate_limit_deferrals_total', help: 'Jobs deferred to the next UTC hour', registers: [register],
});
export const smtpLatency = new Histogram({
  name: 'reach_smtp_send_duration_seconds', help: 'Duration of an SMTP send attempt in seconds',
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5], registers: [register],
});

const queueDepth = new Gauge({
  name: 'reach_queue_depth', help: 'Current email jobs in Redis by state',
  labelNames: ['state'] as const, registers: [register],
});

export async function metrics(includeQueue: boolean) {
  if (includeQueue) {
    const counts = await emailQueue.getJobCounts('waiting', 'active', 'delayed');
    for (const state of ['waiting', 'active', 'delayed'] as const) {
      queueDepth.set({ state }, counts[state]);
    }
  }
  return { contentType: register.contentType, body: await register.metrics() };
}

export function startWorkerMetrics(port: number) {
  return createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    try {
      const result = await metrics(false);
      res.writeHead(200, { 'Content-Type': result.contentType }).end(result.body);
    } catch {
      res.writeHead(503).end();
    }
  }).listen(port);
}
