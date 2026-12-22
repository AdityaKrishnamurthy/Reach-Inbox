import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { config } from '../config/env';
import { ResendService } from '../services/resend.service';
import { SmtpService } from '../services/smtp.service';
import { SenderService } from '../services/sender.service';
import nodemailer from 'nodemailer';

const originalMail = { ...config.mail };
const originalSmtp = { ...config.smtp };
const payload = { to: 'recipient@example.test', subject: 'Provider test', html: '<p>Hello</p>', messageId: '<scheduled-row@reach-inbox>' };

beforeEach(() => {
  Object.assign(config.mail, { provider: 'resend', resendApiKey: 're_test_secret' });
  Object.assign(config.smtp, { fromEmail: 'verified@sender.example', fromName: 'Test sender' });
});

afterEach(() => {
  Object.assign(config.mail, originalMail);
  Object.assign(config.smtp, originalSmtp);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('selects HTTPS delivery and preserves the stable idempotency key', async () => {
  const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'provider-message-1' }), { status: 200 }));
  vi.stubGlobal('fetch', request);
  const smtp = vi.spyOn(SmtpService, 'getTransporter');
  const result = await SmtpService.sendEmail(payload);
  expect(result).toEqual({ messageId: 'provider-message-1', previewUrl: null,
    response: 'Accepted by Resend; recipient delivery is not confirmed.' });
  const [url, options] = request.mock.calls[0];
  expect(url).toBe('https://api.resend.com/emails');
  expect(options.headers).toMatchObject({ Authorization: 'Bearer re_test_secret', 'Idempotency-Key': payload.messageId });
  expect(options.redirect).toBe('error');
  expect(JSON.parse(options.body)).toMatchObject({ from: 'Test sender <verified@sender.example>', to: [payload.to], subject: payload.subject });
  expect(smtp).not.toHaveBeenCalled();
});

test('uses a verified shared From identity and the selected sender as Reply-To', async () => {
  const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'message-2' })));
  vi.stubGlobal('fetch', request);
  await ResendService.sendEmail({ ...payload, sender: { email: 'reply@example.test' } as any });
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    from: 'Test sender <verified@sender.example>', reply_to: ['reply@example.test'],
  });
});

test.each([401, 403, 422])('permanent HTTP %i errors are sanitized and never fall back to SMTP', async (status) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('re_test_secret recipient@example.test', { status })));
  const smtp = vi.spyOn(SmtpService, 'getTransporter');
  let error: any;
  try { await SmtpService.sendEmail(payload); } catch (caught) { error = caught; }
  expect(error).toMatchObject({ permanent: true });
  expect(error.message).toContain(`HTTP ${status}`);
  expect(error.message).not.toContain('re_test_secret');
  expect(error.message).not.toContain(payload.to);
  expect(smtp).not.toHaveBeenCalled();
});

test.each([408, 409, 429, 500, 503])('transient HTTP %i remains retryable', async (status) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status })));
  await expect(ResendService.sendEmail(payload)).rejects.toMatchObject({ permanent: false });
});

test('missing credentials fail before any network request', async () => {
  config.mail.resendApiKey = '';
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  await expect(ResendService.sendEmail(payload)).rejects.toMatchObject({ permanent: true });
  expect(request).not.toHaveBeenCalled();
});

test('requires a stable key and a configured verified From address', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  await expect(ResendService.sendEmail({ ...payload, messageId: undefined })).rejects.toMatchObject({ permanent: true });
  config.smtp.fromEmail = 'demo@example.test';
  await expect(ResendService.sendEmail(payload)).rejects.toMatchObject({ permanent: true });
  expect(request).not.toHaveBeenCalled();
});

test('never reports success without an upstream message ID', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')));
  await expect(ResendService.sendEmail(payload)).rejects.toMatchObject({ permanent: false });
});

test('HTTPS senders do not create Ethereal accounts or keep SMTP credentials', async () => {
  const account = vi.spyOn(nodemailer, 'createTestAccount');
  const credentials = await SenderService.resolveCredentials({ smtpUser: 'unused', smtpPass: 'unused' });
  expect(credentials).toMatchObject({ smtpUser: '', smtpPass: '', ownInbox: false });
  expect(account).not.toHaveBeenCalled();
});

test('unknown providers fail instead of silently selecting SMTP', async () => {
  config.mail.provider = 'unknown';
  await expect(SmtpService.sendEmail(payload)).rejects.toMatchObject({ permanent: true });
});
