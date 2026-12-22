// HTTP handlers for listing active sender identities and creating new ones.
// A sender without SMTP credentials gets its own auto-created Ethereal inbox
// (see sender.service.ts). Every sender has independent rate-limit and delay
// counters in Redis.

import { Request, Response } from 'express';
import { z } from 'zod';
import { query } from '../db';
import { Sender } from '../types/db';
import { SenderService } from '../services/sender.service';
import { config } from '../config/env';

const createSenderSchema = z.object({
  displayName: z.string().min(1, 'Display name is required').max(255),
  email: z.string().email('Must be a valid email address'),
  // Optional real Ethereal SMTP credentials (from ethereal.email) for a genuinely
  // separate test inbox. Left blank, this sender falls back to the same
  // auto-generated Ethereal test account the default sender uses.
  smtpUser: z.string().optional(),
  smtpPass: z.string().optional(),
  smtpHost: z.string().optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
}).refine((d) => Boolean(d.smtpUser) === Boolean(d.smtpPass), {
  message: 'Provide both SMTP user and password, or neither',
  path: ['smtpPass'],
});

export class SenderController {
  /**
   * GET /api/senders
   * Lists available active senders
   */
  static async listSenders(req: Request, res: Response): Promise<void> {
    try {
      const result = await query<Sender>(
        `SELECT id, display_name, email, is_default, active, created_at,
              (smtp_user <> '' AND smtp_pass <> 'demopass') AS own_inbox
       FROM senders WHERE active = TRUE ORDER BY is_default DESC, display_name ASC`
      );

      res.json({
        senders: result.rows.map((sender) => config.mail.provider === 'resend' ? { ...sender, own_inbox: false } : sender),
        mailProvider: config.mail.provider,
      });
    } catch (error: any) {
      console.error('[List Senders Error]:', error);
      res.status(500).json({ error: 'Failed to retrieve senders' });
    }
  }

  /**
   * POST /api/senders
   * Creates a new sender identity (supports the multi-sender / per-sender
   * rate-limiting requirement - each sender gets its own Redis rate-limit
   * counters via schedule.service.ts and rate-limit.service.ts).
   */
  static async createSender(req: Request, res: Response): Promise<void> {
    try {
      const parseResult = createSenderSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({
          error: 'Validation failed',
          details: parseResult.error.flatten().fieldErrors,
        });
        return;
      }

      const { displayName, smtpUser, smtpPass, smtpHost, smtpPort } = parseResult.data;
      const email = parseResult.data.email.trim().toLowerCase();

      const existing = await query(
        'SELECT 1 FROM senders WHERE active = TRUE AND LOWER(email) = $1 LIMIT 1',
        [email]
      );
      if (existing.rows.length > 0) {
        res.status(409).json({ error: 'A sender with this email already exists' });
        return;
      }

      const creds = await SenderService.resolveCredentials({ smtpUser, smtpPass, smtpHost, smtpPort });

      const result = await query<Sender>(
        `INSERT INTO senders (display_name, email, smtp_host, smtp_port, smtp_user, smtp_pass, smtp_secure, is_default, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, TRUE)
         RETURNING id, display_name, email, is_default, active, created_at`,
        [displayName, email, creds.smtpHost, creds.smtpPort, creds.smtpUser, creds.smtpPass, creds.smtpSecure]
      );

      res.status(201).json({ sender: { ...result.rows[0], own_inbox: creds.ownInbox } });
    } catch (error: any) {
      console.error('[Create Sender Error]:', error);
      res.status(500).json({ error: 'Failed to create sender' });
    }
  }
}
