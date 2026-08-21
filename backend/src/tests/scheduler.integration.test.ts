import { once } from 'node:events';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { integrationEnabled, startInfrastructure } from './infra';

describe.skipIf(!integrationEnabled)('scheduler integration', () => {
  const cleanup: Array<() => Promise<unknown>> = [];
  let baseUrl: string;

  beforeAll(async () => {
    await startInfrastructure(cleanup);
    const { pool } = await import('../db');
    cleanup.unshift(() => pool.end());
    const { redis } = await import('../config/redis');
    cleanup.unshift(async () => redis.disconnect());
    const { emailQueue } = await import('../queue/email.queue');
    cleanup.unshift(async () => {
      const client = await emailQueue.client;
      await emailQueue.close();
      client.disconnect();
    });
    const { runMigrations } = await import('../db/migrate');
    await runMigrations();
    const { createApp } = await import('../app');
    const server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cleanup.unshift(() => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }));
  }, 120_000);

  afterAll(async () => {
    const errors: unknown[] = [];
    for (const dispose of cleanup) {
      try {
        await dispose();
      } catch (error) {
        errors.push(error);
      }
    }
    vi.unstubAllEnvs();
    if (errors.length) throw new AggregateError(errors, 'Integration cleanup failed');
  }, 30_000);

  it('reports that the database and Redis are connected', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ db: 'connected', redis: 'connected' });
  });
});
