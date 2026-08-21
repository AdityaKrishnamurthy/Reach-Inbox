import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, Wait } from 'testcontainers';
import { vi } from 'vitest';

export const integrationEnabled = process.env.RUN_INTEGRATION_TESTS === '1';

export async function startInfrastructure(cleanup: Array<() => Promise<unknown>>) {
  const { TEST_POSTGRES_URL, TEST_REDIS_URL } = process.env;
  if (TEST_POSTGRES_URL || TEST_REDIS_URL) {
    if (!TEST_POSTGRES_URL || !TEST_REDIS_URL) {
      throw new Error('Set both TEST_POSTGRES_URL and TEST_REDIS_URL for disposable local services.');
    }
    const postgres = new URL(TEST_POSTGRES_URL);
    const redis = new URL(TEST_REDIS_URL);
    if (postgres.hostname !== '127.0.0.1' || postgres.pathname !== '/reach_test' ||
        redis.hostname !== '127.0.0.1') {
      throw new Error('Test services must use loopback and the reach_test database.');
    }
    vi.stubEnv('DATABASE_URL', TEST_POSTGRES_URL);
    vi.stubEnv('REDIS_URL', TEST_REDIS_URL);
    return;
  }

  const postgres = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('reach_test')
    .start();
  cleanup.unshift(() => postgres.stop());
  const redis = await new GenericContainer('redis:7-alpine')
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
    .start();
  cleanup.unshift(() => redis.stop());
  vi.stubEnv('DATABASE_URL', postgres.getConnectionUri());
  vi.stubEnv('REDIS_URL', `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`);
}
