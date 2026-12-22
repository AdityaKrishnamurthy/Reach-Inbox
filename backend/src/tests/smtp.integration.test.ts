import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, expect, it, vi } from 'vitest';
import { GenericContainer } from 'testcontainers';
import { integrationEnabled, startInfrastructure } from './infra';

const cleanup: Array<() => Promise<unknown>> = [];

afterAll(async () => {
  const failures: unknown[] = [];
  for (const dispose of cleanup) {
    try { await dispose(); } catch (error) { failures.push(error); }
  }
  vi.unstubAllEnvs();
  if (failures.length) throw new AggregateError(failures, 'SMTP integration cleanup failed');
}, 30_000);

it.skipIf(!integrationEnabled)('delivers scheduled SMTP and HTTPS mail without duplicate scheduling', async () => {
  await startInfrastructure(cleanup);
  const mailpit = await new GenericContainer('axllent/mailpit:v1.27.4')
    .withExposedPorts(1025, 8025)
    .start();
  cleanup.unshift(() => mailpit.stop());
  vi.stubEnv('SMTP_HOST', mailpit.getHost());
  vi.stubEnv('SMTP_PORT', String(mailpit.getMappedPort(1025)));
  vi.stubEnv('SMTP_USER', '');
  vi.stubEnv('SMTP_PASS', '');
  vi.stubEnv('SEND_RETRY_BACKOFF_MS', '50');

  const { pool, query } = await import('../db');
  cleanup.unshift(() => pool.end());
  const { redis } = await import('../config/redis');
  cleanup.unshift(async () => redis.disconnect());
  const { emailQueue } = await import('../queue/email.queue');
  cleanup.unshift(async () => {
    const connection = await emailQueue.client;
    await emailQueue.close();
    connection.disconnect();
  });
  const { runMigrations } = await import('../db/migrate');
  await runMigrations();
  const { AuthService } = await import('../services/auth.service');
  const user = await AuthService.upsertGoogleUser({
    sub: 'smtp-capture-test', name: 'SMTP test', email: 'owner@example.test',
  });
  const cookie = `reachinbox_token=${AuthService.generateSessionToken(user)}`;
  const { createApp } = await import('../app');
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.unshift(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = { cookie, 'Content-Type': 'application/json' };
  const { randomUUID } = await import('node:crypto');
  const payload = {
    recipients: ['recipient@example.test'], subject: 'Real scheduled SMTP verification',
    body: '<p>Captured locally without external delivery.</p>', delayMs: 1, requestId: randomUUID(),
  };
  const schedule = await fetch(`${base}/api/schedules`, { method: 'POST', headers, body: JSON.stringify(payload) });
  expect(schedule.status).toBe(201);
  const scheduled = await schedule.json();
  expect(scheduled.scheduledCount).toBe(1);
  const repeat = await fetch(`${base}/api/schedules`, { method: 'POST', headers, body: JSON.stringify(payload) });
  expect((await repeat.json()).campaignId).toBe(scheduled.campaignId);

  const { startEmailWorker, stopEmailWorker } = await import('../worker/email.worker');
  cleanup.unshift(stopEmailWorker);
  startEmailWorker();
  await vi.waitFor(async () => {
    const rows = (await query('SELECT status, sent_at, failure_reason FROM scheduled_emails WHERE campaign_id = $1',
      [scheduled.campaignId])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'sent', failure_reason: null });
    expect(rows[0].sent_at).toBeTruthy();
  }, { timeout: 15_000, interval: 100 });
  await stopEmailWorker();

  const capture = await fetch(`http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}/api/v1/messages`);
  expect(capture.status).toBe(200);
  const inbox = await capture.json();
  expect(inbox.total).toBe(1);
  expect(inbox.messages[0].Subject).toBe(payload.subject);
  expect(inbox.messages[0].To).toEqual([expect.objectContaining({ Address: 'recipient@example.test' })]);
  const campaign = (await query('SELECT status FROM campaigns WHERE id = $1', [scheduled.campaignId])).rows;
  expect(campaign).toEqual([{ status: 'completed' }]);

  // Exercise HTTPS over a real socket, capturing the provider boundary locally.
  // This proves the app pipeline, not delivery by the real Resend service.
  const requests: Array<{ key: string | string[] | undefined; body: any }> = [];
  const provider = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push({ key: req.headers['idempotency-key'], body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.writeHead(requests.length === 1 ? 429 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(requests.length === 1 ? { message: 'Rate limited' } : { id: 'captured-https-message' }));
  }).listen(0, '127.0.0.1');
  await once(provider, 'listening');
  cleanup.unshift(() => new Promise<void>((resolve, reject) => provider.close((error) => error ? reject(error) : resolve())));
  const originalFetch = globalThis.fetch;
  const captureUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/emails`;
  const intercept = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
    originalFetch(String(input) === 'https://api.resend.com/emails' ? captureUrl : input, init));
  cleanup.unshift(async () => { intercept.mockRestore(); });
  const { config } = await import('../config/env');
  const previousMail = { ...config.mail };
  const previousFrom = config.smtp.fromEmail;
  cleanup.unshift(async () => { Object.assign(config.mail, previousMail); config.smtp.fromEmail = previousFrom; });
  Object.assign(config.mail, { provider: 'resend', resendApiKey: 're_local_test_only' });
  config.smtp.fromEmail = 'verified@sender.example';
  const senderResponse = await fetch(`${base}/api/senders`, { method: 'POST', headers,
    body: JSON.stringify({ displayName: 'HTTPS sender', email: 'reply@example.test' }) });
  expect(senderResponse.status).toBe(201);
  const identity = (await senderResponse.json()).sender;
  expect(identity.own_inbox).toBe(false);
  const identities = await (await fetch(`${base}/api/senders`, { headers })).json();
  expect(identities.mailProvider).toBe('resend');
  const httpsPayload = { ...payload, requestId: randomUUID(), senderId: identity.id, subject: 'HTTPS retry verification' };
  const queued = await fetch(`${base}/api/schedules`, { method: 'POST', headers, body: JSON.stringify(httpsPayload) });
  expect(queued.status).toBe(201);
  const httpsCampaign = await queued.json();
  startEmailWorker();
  await vi.waitFor(async () => {
    const rows = (await query('SELECT status, attempts FROM scheduled_emails WHERE campaign_id = $1', [httpsCampaign.campaignId])).rows;
    expect(rows).toEqual([{ status: 'sent', attempts: 2 }]);
  }, { timeout: 15_000, interval: 100 });
  await stopEmailWorker();
  expect(requests).toHaveLength(2);
  expect(requests[0].key).toBeTruthy();
  expect(requests[1].key).toBe(requests[0].key);
  expect(requests[1].body).toEqual(requests[0].body);
  expect(requests[0].body).toMatchObject({ from: 'Scheduler Demo <verified@sender.example>', reply_to: ['reply@example.test'] });
  expect((await query('SELECT status FROM campaigns WHERE id = $1', [httpsCampaign.campaignId])).rows)
    .toEqual([{ status: 'completed' }]);
}, 120_000);
