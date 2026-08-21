// Entry point for running the BullMQ email worker as its own process,
// separate from the HTTP server in src/index.ts. Start several of these to
// scale sending independently of the API (set RUN_WORKER_IN_API=false on the
// API so it only schedules).

import { startEmailWorker, stopEmailWorker } from './email.worker';

console.log('[Standalone Worker] Starting email worker...');
startEmailWorker();

const handleExit = async () => {
  console.log('[Standalone Worker] Received shutdown signal. Cleaning up...');
  await stopEmailWorker();
  process.exit(0);
};

process.on('SIGTERM', handleExit);
process.on('SIGINT', handleExit);
