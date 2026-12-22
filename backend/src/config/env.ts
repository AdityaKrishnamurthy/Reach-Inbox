// Centralized environment configuration for the backend. Loads .env files
// and exposes a single typed config object (server, database, Redis,
// session, Google OAuth, worker, and SMTP settings) so the rest of the app
// never reads process.env directly.

import dotenv from 'dotenv';
import path from 'path';

// Load root or local .env
if (process.env.NODE_ENV !== 'test') {
  dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
  dotenv.config();
}

export const config = {
  port: parseInt(process.env.PORT || '5000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/email_scheduler',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  shutdownTimeoutMs: parseInt(process.env.SHUTDOWN_TIMEOUT_MS || '30000', 10),
  sessionSecret: process.env.SESSION_SECRET || 'local_session_secret_change_before_production_32chars',
  mail: {
    provider: process.env.MAIL_PROVIDER || 'smtp',
    resendApiKey: process.env.RESEND_API_KEY || '',
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    callbackUrl: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/api/auth/google/callback',
  },
  worker: {
    metricsPort: parseInt(process.env.WORKER_METRICS_PORT || '0', 10),
    // When false the API only schedules; run `npm run worker` processes to send.
    runInApi: process.env.RUN_WORKER_IN_API !== 'false',
    concurrency: parseInt(process.env.WORKER_CONCURRENCY || '5', 10),
    // Longest an idle worker blocks on Redis before polling again. New jobs
    // wake it at once; a longer wait saves commands on metered Redis (Upstash).
    drainDelaySeconds: parseInt(process.env.WORKER_DRAIN_DELAY_SECONDS || '30', 10),
    maxAttempts: parseInt(process.env.SEND_MAX_ATTEMPTS || '5', 10),
    retryBackoffMs: parseInt(process.env.SEND_RETRY_BACKOFF_MS || '5000', 10),
    defaultHourlyLimit: parseInt(process.env.DEFAULT_HOURLY_LIMIT || '50', 10),
    defaultDelayMs: parseInt(process.env.DEFAULT_DELAY_MS || '2000', 10),
  },
  smtp: {
    host: process.env.SMTP_HOST || 'smtp.ethereal.email',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    fromName: process.env.SMTP_FROM_NAME || 'Scheduler Demo',
    fromEmail: process.env.SMTP_FROM_EMAIL || 'demo@example.test',
  }
};
