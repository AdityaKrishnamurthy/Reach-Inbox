import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { config } from '../config/env';
import { SmtpService } from '../services/smtp.service';
import type { Sender } from '../types/db';

const originalSmtp = { ...config.smtp };

afterEach(() => {
  Object.assign(config.smtp, originalSmtp);
  vi.restoreAllMocks();
});

function sender(overrides: Partial<Sender> = {}): Sender {
  return {
    id: randomUUID(), display_name: 'Test sender', email: 'sender@example.test',
    smtp_host: 'smtp.ethereal.email', smtp_port: 587,
    smtp_user: 'demo@ethereal.email', smtp_pass: 'demopass', smtp_secure: false,
    is_default: false, active: true, created_at: new Date(), updated_at: new Date(),
    ...overrides,
  };
}

test('uses the configured SMTP sink for a legacy placeholder sender', async () => {
  Object.assign(config.smtp, { host: '127.0.0.1', port: 1025, user: '', pass: '' });
  const create = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({} as any);
  const account = vi.spyOn(nodemailer, 'createTestAccount');
  await SmtpService.getTransporter(sender());
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    host: '127.0.0.1', port: 1025, secure: false, auth: undefined,
  }));
  expect(account).not.toHaveBeenCalled();
});

test('enables implicit TLS for authenticated port 465 senders', async () => {
  const create = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({} as any);
  await SmtpService.getTransporter(sender({
    smtp_host: 'smtp.example.test', smtp_port: 465,
    smtp_user: 'test-user', smtp_pass: 'test-password', smtp_secure: false,
  }));
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    host: 'smtp.example.test', port: 465, secure: true,
  }));
});

test('does not cache an unauthenticated Ethereal transport after account creation fails', async () => {
  Object.assign(config.smtp, { host: 'smtp.ethereal.email', port: 587, user: '', pass: '' });
  const create = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({} as any);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const account = vi.spyOn(nodemailer, 'createTestAccount').mockRejectedValue(new Error('Account service unavailable'));
  const identity = sender();
  await expect(SmtpService.getTransporter(identity)).rejects.toThrow('Ethereal test account');
  await expect(SmtpService.getTransporter(identity)).rejects.toThrow('Ethereal test account');
  expect(account).toHaveBeenCalledTimes(2);
  expect(create).not.toHaveBeenCalled();
});
