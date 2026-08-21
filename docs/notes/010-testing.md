# Integration tests on real PostgreSQL and Redis

Backend tests run on Vitest. Unit tests cover recipient parsing and the rate-limit service. The integration suite starts PostgreSQL 16 and Redis 7 through Testcontainers, applies the schema, and drives the real Express app over HTTP. Set `RUN_INTEGRATION_TESTS=1` to enable it. GitHub runners have Docker, so CI runs the full suite on every push.

Machines without Docker can point the suite at disposable native services with `TEST_POSTGRES_URL` and `TEST_REDIS_URL`. The helper only accepts loopback hosts and a database named `reach_test`, so it cannot be aimed at a real database by mistake.

The suite checks the guarantees the README makes:

- Scheduling a campaign writes one row and one delayed BullMQ job per recipient, using the row id as `jobId`.
- Deleting jobs from Redis and running the boot-time reconciliation re-enqueues them without duplicates.
- Processing the same job twice calls the mocked SMTP transport once.
- Parallel Lua reservations never exceed the hourly quota or the minimum spacing.
- Protected routes reject a missing or invalid session cookie, and the OAuth callback upserts the user.
- Bad CSV input, past start times, and a zero delay return 400.
- Archive, trash, restore, and permanent delete keep views and the queue in sync, and a rejected SMTP delivery is stored as failed.

Coverage is measured on `src/services` and `src/worker` with the v8 provider.

## Interview questions

1. Why test against real PostgreSQL and Redis rather than mocks for the queue and rate limiter?
2. How does the reconciliation test simulate a Redis data loss?
3. What does counting SMTP transport calls prove about idempotency, and what does it not prove?
4. How would you show that a Lua script is atomic under concurrent callers?
5. What stops the integration helper from wiping a developer's real database?
