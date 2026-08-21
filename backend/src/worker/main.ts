// Entry point for running the BullMQ email worker as its own process,
// separate from the HTTP server in src/index.ts. Start several of these to
// scale sending independently of the API (set RUN_WORKER_IN_API=false on the
// API so it only schedules).

import { startEmailWorker } from './email.worker';
import { exitOnSignals } from '../lifecycle';
import { config } from '../config/env';
import { startWorkerMetrics } from '../metrics';

console.log('[Standalone Worker] Starting email worker...');
startEmailWorker();
const server = config.worker.metricsPort > 0 ? startWorkerMetrics(config.worker.metricsPort) : undefined;
exitOnSignals('Standalone Worker', server);
