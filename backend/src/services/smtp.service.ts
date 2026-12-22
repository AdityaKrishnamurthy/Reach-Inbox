// Mail delivery boundary: delegates HTTPS delivery to Resend when selected.
// Otherwise it uses Nodemailer/Ethereal and caches one transporter per sender,
// falls back to an Ethereal test account when a sender has no credentials.
// Reports transport failures to the worker's retry policy.

import nodemailer, { Transporter } from 'nodemailer';
import { config } from '../config/env';
import { Sender } from '../types/db';
import { EmailProviderError, ResendService } from './resend.service';

export interface SendEmailPayload {
  sender?: Sender | null;
  to: string;
  subject: string;
  html?: string;
  text?: string;
  /** Stable Message-ID so receiving servers can drop a duplicate delivery. */
  messageId?: string;
}

export interface SendEmailResult {
  messageId: string;
  previewUrl: string | null;
  response: string;
}

export class SmtpService {
  private static cachedTransporters = new Map<string, Transporter>();
  private static defaultEtherealAccount: Awaited<ReturnType<typeof nodemailer.createTestAccount>> | null = null;

  /**
   * Initializes or retrieves a default Ethereal test account if credentials are not specified
   */
  private static async getDefaultEtherealAccount(): Promise<Awaited<ReturnType<typeof nodemailer.createTestAccount>> | null> {
    if (!this.defaultEtherealAccount) {
      if (config.smtp.user && config.smtp.pass) {
        this.defaultEtherealAccount = {
          user: config.smtp.user,
          pass: config.smtp.pass,
          smtp: { host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465 },
          imap: { host: 'imap.ethereal.email', port: 993, secure: true },
          pop3: { host: 'pop3.ethereal.email', port: 995, secure: true },
          web: 'https://ethereal.email',
        };
      } else {
        try {
          console.log('[SMTP] Creating Ethereal test account...');
          this.defaultEtherealAccount = await nodemailer.createTestAccount();
          console.log(`[SMTP] Ethereal account ready: ${this.defaultEtherealAccount.user}`);
        } catch (err: any) {
          console.warn('[SMTP] Could not create remote Ethereal account.');
          throw new Error('Unable to create an Ethereal test account; retry or configure SMTP credentials.');
        }
      }
    }
    return this.defaultEtherealAccount;
  }

  /**
   * Creates or gets cached Nodemailer Transporter for a sender
   */
  static async getTransporter(sender?: Sender | null): Promise<{ transporter: Transporter; fromAddress: string }> {
    const senderKey = sender ? sender.id : 'default';

    if (this.cachedTransporters.has(senderKey)) {
      const transporter = this.cachedTransporters.get(senderKey)!;
      const fromAddress = sender
        ? `"${sender.display_name}" <${sender.email}>`
        : `"${config.smtp.fromName}" <${config.smtp.fromEmail}>`;
      return { transporter, fromAddress };
    }

    let host = sender?.smtp_host || config.smtp.host;
    let port = sender?.smtp_port || config.smtp.port;
    let user = sender?.smtp_user || config.smtp.user;
    let pass = sender?.smtp_pass || config.smtp.pass;
    let secure = sender?.smtp_secure || port === 465;
    const fromEmail = sender?.email || config.smtp.fromEmail;
    const fromName = sender?.display_name || config.smtp.fromName;

    // A sender without real credentials uses the app's default transport.
    // Only when that transport is Ethereal do we need a generated test account;
    // another host (for example local Mailpit) is used exactly as configured.
    if (!user || !pass || pass === 'demopass') {
      host = config.smtp.host;
      port = config.smtp.port;
      user = config.smtp.user;
      pass = config.smtp.pass;
      secure = port === 465;
    }

    if (host === 'smtp.ethereal.email' && (!user || !pass)) {
      const ethereal = await this.getDefaultEtherealAccount();
      if (ethereal) {
        host = ethereal.smtp.host;
        port = ethereal.smtp.port;
        user = ethereal.user;
        pass = ethereal.pass;
        secure = ethereal.smtp.secure;
        // Keep the sender's own From address so each sender stays distinct
        // in the inbox, even on the shared fallback account.
      }
    }

    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user && pass ? { user, pass } : undefined,
      connectionTimeout: 4000,
      greetingTimeout: 4000,
      socketTimeout: 4000,
    });

    this.cachedTransporters.set(senderKey, transporter);

    const fromAddress = `"${fromName}" <${fromEmail}>`;
    return { transporter, fromAddress };
  }

  /**
   * Sends an email via SMTP and captures any provider preview URL.
   */
  static async sendEmail(payload: SendEmailPayload): Promise<SendEmailResult> {
    if (config.mail.provider === 'resend') return ResendService.sendEmail(payload);
    if (config.mail.provider !== 'smtp') {
      throw new EmailProviderError('MAIL_PROVIDER must be smtp or resend.', true);
    }
    const { sender, to, subject, html, text, messageId } = payload;
    const { transporter, fromAddress } = await this.getTransporter(sender);

    const mailOptions = {
      from: fromAddress,
      to,
      subject,
      text: text || html?.replace(/<[^>]*>?/gm, '') || '',
      html: html || text,
      ...(messageId ? { messageId } : {}),
    };

    const info = await transporter.sendMail(mailOptions);
    const previewUrl = nodemailer.getTestMessageUrl(info) || null;
    return {
      messageId: info.messageId,
      previewUrl: typeof previewUrl === 'string' ? previewUrl : null,
      response: info.response || 'Message sent',
    };
  }
}
