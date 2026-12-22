import { config } from '../config/env';
import type { SendEmailPayload, SendEmailResult } from './smtp.service';

export class EmailProviderError extends Error {
  constructor(message: string, readonly permanent: boolean) {
    super(message);
    this.name = 'EmailProviderError';
  }
}

/** HTTPS delivery uses one verified From identity and each sender's Reply-To. */
export class ResendService {
  static async sendEmail(payload: SendEmailPayload): Promise<SendEmailResult> {
    if (!config.mail.resendApiKey) {
      throw new EmailProviderError('Resend is selected but RESEND_API_KEY is missing.', true);
    }
    if (!payload.messageId || payload.messageId.length > 256) {
      throw new EmailProviderError('HTTPS delivery requires a stable message ID of at most 256 characters.', true);
    }
    if (!config.smtp.fromEmail || config.smtp.fromEmail.endsWith('.test')) {
      throw new EmailProviderError('Set SMTP_FROM_EMAIL to your verified Resend sender address.', true);
    }
    // Only the fixed provider origin receives credentials. Never follow redirects.
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: `Bearer ${config.mail.resendApiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': payload.messageId,
      },
      body: JSON.stringify({
        from: `${config.smtp.fromName.replace(/[\r\n"<>]/g, '')} <${config.smtp.fromEmail}>`,
        to: [payload.to], subject: payload.subject,
        ...(payload.html ? { html: payload.html } : {}),
        text: payload.text || payload.html?.replace(/<[^>]*>?/gm, '') || '',
        ...(payload.sender?.email ? { reply_to: [payload.sender.email] } : {}),
        headers: { 'Message-ID': payload.messageId },
      }),
    });
    if (!response.ok) {
      // Do not log/return upstream bodies: they can echo credentials or addresses.
      const permanent = response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status);
      throw new EmailProviderError(`Resend rejected the request (HTTP ${response.status}). Check credentials, verified sender and quota.`, permanent);
    }
    const data: unknown = await response.json().catch(() => null);
    if (!data || typeof data !== 'object' || !('id' in data) || typeof data.id !== 'string' || !data.id) {
      throw new EmailProviderError('Resend returned no message ID; acceptance could not be confirmed.', false);
    }
    return { messageId: data.id, previewUrl: null, response: 'Accepted by Resend; recipient delivery is not confirmed.' };
  }
}
