import { afterEach, expect, test, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { config } from '../config/env';
import { SenderService } from '../services/sender.service';

const originalHost = config.smtp.host;

afterEach(() => {
  config.smtp.host = originalHost;
  vi.restoreAllMocks();
});

function fakeAccount(user: string) {
  return {
    user,
    pass: `${user}-pass`,
    smtp: { host: 'smtp.ethereal.email', port: 587, secure: false },
    imap: { host: 'imap.ethereal.email', port: 993, secure: true },
    pop3: { host: 'pop3.ethereal.email', port: 995, secure: true },
    web: 'https://ethereal.email',
  };
}

test('keeps supplied SMTP credentials', async () => {
  const create = vi.spyOn(nodemailer, 'createTestAccount');
  const creds = await SenderService.resolveCredentials({ smtpUser: 'me@ethereal.email', smtpPass: 'secret' });
  expect(creds).toMatchObject({ smtpUser: 'me@ethereal.email', smtpPass: 'secret', ownInbox: true });
  expect(create).not.toHaveBeenCalled();
});

test('gives each new sender its own Ethereal inbox', async () => {
  config.smtp.host = 'smtp.ethereal.email';
  vi.spyOn(nodemailer, 'createTestAccount')
    .mockResolvedValueOnce(fakeAccount('first') as any)
    .mockResolvedValueOnce(fakeAccount('second') as any);

  const a = await SenderService.resolveCredentials({});
  const b = await SenderService.resolveCredentials({});
  expect(a).toMatchObject({ smtpUser: 'first', smtpPass: 'first-pass', ownInbox: true });
  expect(b).toMatchObject({ smtpUser: 'second', ownInbox: true });
});

test('falls back to the shared transport when Ethereal is unreachable', async () => {
  config.smtp.host = 'smtp.ethereal.email';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(nodemailer, 'createTestAccount').mockRejectedValue(new Error('offline'));
  const creds = await SenderService.resolveCredentials({});
  expect(creds).toMatchObject({ smtpUser: '', smtpPass: '', ownInbox: false });
});

test('uses the shared transport for non-Ethereal hosts such as Mailpit', async () => {
  config.smtp.host = 'mailpit';
  const create = vi.spyOn(nodemailer, 'createTestAccount');
  const creds = await SenderService.resolveCredentials({});
  expect(creds).toMatchObject({ smtpHost: 'mailpit', smtpUser: '', ownInbox: false });
  expect(create).not.toHaveBeenCalled();
});
