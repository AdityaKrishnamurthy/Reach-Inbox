# Reach-Inbox

[![CI](https://github.com/AdityaKrishnamurthy/Reach-Inbox/actions/workflows/ci.yml/badge.svg)](https://github.com/AdityaKrishnamurthy/Reach-Inbox/actions/workflows/ci.yml)

Reach-Inbox lets you schedule email batches and follow each recipient's state from the dashboard. PostgreSQL stores the schedule, and BullMQ delivers each job when it is due. The backend reconciles pending rows at startup, so a restart between saving and enqueueing does not silently drop the schedule. The dashboard supports recipient uploads, multiple senders (each new sender gets its own Ethereal test inbox), per-sender pacing, and Google sign-in.

[Watch the scheduling and restart walkthrough](https://youtu.be/WUhHIoa0FJI)

## Run locally

Use Node.js 24 and Docker Compose, or provide PostgreSQL 16 and Redis 7 separately.

1. Run `npm ci` at the repository root.
2. Copy `.env.example` to `.env`. Fill in `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`. Register `http://localhost:5000/api/auth/google/callback` as the Google redirect URI.
3. Start PostgreSQL and Redis with `docker compose up -d`.
4. Run `npm run migrate --workspace=backend`, then `npm run dev`. Open <http://localhost:3000>. The API listens at <http://localhost:5000>.

Fresh local databases are called `email_scheduler`. For an existing Compose volume using the previous `reachinbox` database, keep `POSTGRES_DB=reachinbox` and point `DATABASE_URL` to that database. PostgreSQL does not rename or recreate a database when these defaults change on an existing volume. A deployed service selects its database through `DATABASE_URL`.

The default mail transport is Ethereal SMTP. Use only test recipients in this setup. The service stores a preview URL when Ethereal returns one. For a local SMTP inbox with no account setup, use the Mailpit stack in the benchmark guide.

Set `RUN_INTEGRATION_TESTS=1` and run `npm test --workspace=backend -- --coverage` to start temporary PostgreSQL 16 and Redis 7 containers. For native services, also set `TEST_POSTGRES_URL` and `TEST_REDIS_URL` to disposable instances on `127.0.0.1` and create a fresh database named `reach_test`.

## Architecture

```mermaid
flowchart LR
  UI["Next.js dashboard"] --> API["Express API"]
  API --> PG[("PostgreSQL schedules and states")]
  API --> Q["BullMQ delayed queue"]
  Q <--> Redis[("Redis")]
  Q --> Worker["Email worker"]
  Worker --> PG
  Worker --> Lua["Atomic sender quota and pacing"]
  Lua --> Redis
  Worker --> SMTP["SMTP sandbox"]
  Boot["Startup reconciliation"] --> PG
  Boot --> Q
```

```mermaid
sequenceDiagram
  participant UI as Dashboard
  participant API as Express API
  participant DB as PostgreSQL
  participant Q as BullMQ
  participant W as Worker
  participant R as Redis Lua
  participant S as SMTP

  UI->>API: Schedule campaign with request key
  API->>DB: Commit campaign and recipient rows
  API->>Q: Enqueue a delayed job for each recipient
  Q->>W: Claim job after its scheduled time
  W->>DB: Read status and deletion flag
  alt Already sent or deleted
    W-->>Q: Skip the send
  else Pending
    W->>R: Acquire a sender slot
    alt Slot available
      W->>DB: Mark processing
      W->>S: Send through configured transport
      S-->>W: Accept message
      W->>DB: Mark sent and save preview URL
    else Hourly cap reached
      W-->>Q: Request deferral to the next window
    end
  end
```

## Design decisions

- **Delayed jobs.** Each recipient gets a job with a calculated due time. The delay lives in the queue and does not require an application cron loop.
- **PostgreSQL as the source of truth.** A campaign and its recipients are committed together before enqueueing. At startup, reconciliation looks for pending rows that need an active queue job.
- **Idempotency at two boundaries.** A client request key protects campaign creation. A stable row ID deduplicates queue jobs, and a worker skips rows already marked sent. The worker stamps `send_started_at` just before the SMTP call; if it dies mid-send and BullMQ redelivers the stalled job, the row is marked *delivery uncertain* instead of being sent again. That makes delivery at-most-once across a crash: no duplicates, with the rare uncertain row visible for manual review. Each message also carries a stable Message-ID.
- **Atomic quotas.** Redis Lua checks and reserves sender limits together. Worker concurrency can exceed one while the quota and minimum gap remain sender-specific.
- **Separate or combined worker.** By default the API process also runs the worker, which suits a single free-tier host. Set `RUN_WORKER_IN_API=false` and start `npm run worker --workspace=backend` (or `npm run start:worker` after a build) to scale sending on its own. `docker compose --profile app up -d --build` runs the API with two workers; add `--scale worker=4` for more. PostgreSQL, Redis, and SMTP still have independent failure modes. Ethereal provides sandbox previews.

## Deployment configuration

The frontend can run on Vercel, the API and worker on Render, PostgreSQL on a managed database, and Redis on Upstash. Set `NEXT_PUBLIC_API_URL` on the frontend and `FRONTEND_URL` on the backend. Configure the production Google callback with `GOOGLE_CALLBACK_URL`. Deploy frontend and API under the same parent domain when relying on first-party cookies. Store runtime credentials in the hosting environment.

## Checks

```sh
npm run build --workspaces
npm test
```

[Architecture notes and interview questions](docs/notes/009-architecture.md)

## Performance

| Local benchmark | Result |
| --- | ---: |
| Schedule 100 recipients | 11.622255851407363 requests/s |
| Scheduling latency, p95 | 437.070005 ms |
| Deliver 600 messages with four workers | 113.56059205193202 emails/s |

[Benchmark setup, one- and two-worker results, and metrics](docs/perf.md) · [Delivery reliability notes](docs/notes/011-reliability.md)

The restart test delivered all 240 recipients after SIGTERM and after a hard kill. The SMTP sink observed one duplicate in the hard-kill run.
