// Resolves the SMTP credentials a new sender is stored with. Supplied
// credentials are kept as given. A sender without credentials gets its own
// auto-created Ethereal inbox when the app sends through Ethereal, so every
// sender has a separate mailbox. When another SMTP host is configured (for
// example Mailpit locally), or Ethereal can't be reached, the sender shares
// the app's default transport instead.

import nodemailer from 'nodemailer';
import { config } from '../config/env';

export interface SenderCredentialInput {
  smtpUser?: string;
  smtpPass?: string;
  smtpHost?: string;
  smtpPort?: number;
}

export interface SenderCredentials {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpSecure: boolean;
  ownInbox: boolean;
}

const ETHEREAL_HOST = 'smtp.ethereal.email';

export class SenderService {
  static async resolveCredentials(input: SenderCredentialInput): Promise<SenderCredentials> {
    if (config.mail.provider === 'resend') {
      return {
        smtpHost: '', smtpPort: 587, smtpUser: '', smtpPass: '', smtpSecure: false, ownInbox: false,
      };
    }
    if (input.smtpUser && input.smtpPass) {
      const port = input.smtpPort || config.smtp.port;
      return {
        smtpHost: input.smtpHost || config.smtp.host,
        smtpPort: port,
        smtpUser: input.smtpUser,
        smtpPass: input.smtpPass,
        smtpSecure: port === 465,
        ownInbox: true,
      };
    }

    if (config.smtp.host === ETHEREAL_HOST) {
      try {
        const account = await nodemailer.createTestAccount();
        return {
          smtpHost: account.smtp.host,
          smtpPort: account.smtp.port,
          smtpUser: account.user,
          smtpPass: account.pass,
          smtpSecure: account.smtp.secure,
          ownInbox: true,
        };
      } catch (err: any) {
        console.warn('[Sender] Could not create an Ethereal inbox; using the shared transport.', err?.message);
      }
    }

    // Empty credentials make SmtpService use the app's default transport.
    return {
      smtpHost: config.smtp.host,
      smtpPort: config.smtp.port,
      smtpUser: '',
      smtpPass: '',
      smtpSecure: false,
      ownInbox: false,
    };
  }
}
