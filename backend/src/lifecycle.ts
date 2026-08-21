// Graceful shutdown shared by the API (src/index.ts) and the standalone
// worker (src/worker/main.ts). On SIGTERM/SIGINT the HTTP server stops
// accepting connections, the worker stops taking new jobs and waits for
// in-flight sends, and then the queue, Redis and PostgreSQL connections
// close. A timeout forces exit if a send hangs.

import type { Server } from 'http';
import { config } from './config/env';
import { redis } from './config/redis';
import { pool } from './db';
import { emailQueue } from './queue/email.queue';
import { stopEmailWorker } from './worker/email.worker';

export async function shutdown(server?: Server): Promise<void> {
  const httpClosed = server
    ? new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      })
    : Promise.resolve();
  await Promise.all([httpClosed, stopEmailWorker()]);
  const queueClient = await emailQueue.client;
  await emailQueue.close();
  await Promise.all([queueClient.quit(), redis.quit(), pool.end()]);
}

export function exitOnSignals(name: string, server?: Server): void {
  let stopping = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    console.log(`[${name}] ${signal} received. Finishing in-flight work...`);
    setTimeout(() => {
      console.error(`[${name}] Shutdown took longer than ${config.shutdownTimeoutMs}ms. Exiting.`);
      process.exit(1);
    }, config.shutdownTimeoutMs).unref();
    shutdown(server).then(
      () => {
        console.log(`[${name}] Shutdown complete.`);
        process.exit(0);
      },
      (err) => {
        console.error(`[${name}] Shutdown error:`, err);
        process.exit(1);
      }
    );
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
}
