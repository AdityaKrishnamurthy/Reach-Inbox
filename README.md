# Reach-Inbox

[![CI](https://github.com/AdityaKrishnamurthy/Reach-Inbox/actions/workflows/ci.yml/badge.svg)](https://github.com/AdityaKrishnamurthy/Reach-Inbox/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/demo-live-00A36C)](https://reach-inbox-lilac-one.vercel.app/)

Reach-Inbox lets you schedule email batches and follow each recipient's state from the dashboard. PostgreSQL stores the schedule, and BullMQ processes each job when it is due. The backend reconciles pending rows at startup, so a restart between saving and enqueueing does not silently drop the schedule. The Next.js dashboard supports recipient uploads, multiple sender identities, per-sender pacing, and Google sign-in. Delivery uses SMTP for local sandbox testing or Resend over HTTPS for hosts that block SMTP.

## Screenshots

Captured from the hosted app with a sample draft.

**Compose:** rich-text editing, recipient uploads, per-sender pacing and hourly limits.

![Reach-Inbox email composer with a sample product-update draft](docs/screenshots/compose.jpg)

**Schedule:** choose a date and time or use a quick preset.

![Reach-Inbox scheduling dialog with custom date and quick time options](docs/screenshots/scheduling.jpg)

## Hosted app

**[Open Reach-Inbox](https://reach-inbox-lilac-one.vercel.app/)** ·
**[API health](https://reach-inbox-v5kt.onrender.com/api/health)**

The frontend runs on Vercel; Render runs the API and worker, Neon PostgreSQL
stores schedules and users, and the existing Redis service holds the queue.
The approved review branch and earlier fixes are merged into `main`.

**Email demo limit:** Resend currently uses its onboarding sender, which can
send only to the project owner's verified test address. A verified Resend
sending domain is still required before general recipients can receive email.
The dashboard reports provider rejections instead of pretending delivery succeeded.

**Sign-in demo limit:** Google OAuth remains in Testing mode with the owner's
test account enabled. Google currently disables publication until its Branding
configuration is complete. Public Google sign-in is not yet verified or enabled.

### Try it out

1. Open the app and choose **Go to Login → Continue with Google**.
2. Open **Compose**, choose a sender, add recipients, a subject and a message.
3. Use **Schedule send later**, or send immediately to an authorized test recipient.
4. Follow the message in **Scheduled** and **Sent**; open it to inspect its state.

Google sign-in, persisted sessions, and a complete hosted test email through
Neon → Redis/BullMQ → Render worker → Resend were verified. Resend reported
the approved test message as **Opened**; the saved message survived page reload.
Render Free can take about a minute to wake after inactivity and can delay
scheduled sends while asleep. Old Render database data was not migrated because
that database's address no longer resolves; this deployment uses a fresh Neon database.

## Features and recent fixes

- Schedule batches from recipient chips or uploaded text/CSV, with rich-text email bodies.
- PostgreSQL persists campaign and recipient states; BullMQ handles delayed jobs, retries, and startup reconciliation.
- Client request keys, stable job IDs and Message-IDs protect against duplicate scheduling and sending. Interrupted sends become **delivery uncertain** for review.
- Redis Lua reserves per-sender quotas and spacing atomically across workers.
- **Resend HTTPS delivery** works without SMTP ports. Each scheduled message supplies the same provider idempotency key on retries; authentication/validation errors fail visibly and rate-limit/server errors remain retryable.
- **Verified sender identity:** Resend uses the configured From address; the selected sender's email becomes Reply-To. Sender setup explains this and hides unrelated SMTP credentials in HTTPS mode.
- **SMTP fixes:** legacy placeholder senders use the configured transport, port 465 enables implicit TLS, and failed Ethereal setup is retried instead of caching an unusable transport.
- Google sign-in replaces the removed non-working email login form. Mobile layouts, custom dropdowns, and listbox scrolling include the previous local fixes.
- A database-free `/api/ping` endpoint and longer idle worker polling support inexpensive hosting.
- The frontend now uses Next.js 16.5.3 and the ESLint CLI; Nodemailer and Zod were updated, and generated TypeScript caches/types are excluded from Git.
- Provider acceptance is distinguished from recipient delivery; the Sent filter reads **Accepted by Provider**.

[Watch the scheduling and restart walkthrough](https://youtu.be/WUhHIoa0FJI)

## Run locally

Use Node.js 24 and Docker Compose, or provide PostgreSQL 16 and Redis 7 separately.

1. Run `npm ci` at the repository root.
2. Copy `.env.example` to `.env`. Fill in `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`. Register `http://localhost:5000/api/auth/google/callback` as the Google redirect URI.
3. Start PostgreSQL and Redis with `docker compose up -d`.
4. Run `npm run migrate --workspace=backend`, then `npm run dev`. Open <http://localhost:3000>. The API listens at <http://localhost:5000>.

Fresh local databases are called `email_scheduler`. For an existing Compose volume using the previous `reachinbox` database, keep `POSTGRES_DB=reachinbox` and point `DATABASE_URL` to that database. PostgreSQL does not rename or recreate a database when these defaults change on an existing volume. A deployed service selects its database through `DATABASE_URL`.

The default `MAIL_PROVIDER=smtp` transport is Ethereal SMTP. Use only test recipients in this setup. New sender identities get separate Ethereal test inboxes when account creation succeeds. The service stores a preview URL when Ethereal returns one. For a local SMTP inbox with no account setup, use the Mailpit stack in the benchmark guide.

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
  Worker --> Transport["SMTP sandbox or Resend HTTPS"]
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
  participant S as SMTP or HTTPS provider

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
    W->>S: Send with stable Message-ID / idempotency key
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
- **Separate or combined worker.** By default the API process also runs the worker, which suits a single free-tier host. Set `RUN_WORKER_IN_API=false` and start `npm run worker --workspace=backend` (or `npm run start:worker` after a build) to scale sending on its own. `docker compose --profile app up -d --build` runs the API with two workers; add `--scale worker=4` for more. PostgreSQL, Redis, and the delivery provider still have independent failure modes. Ethereal provides sandbox previews.
- **HTTPS provider retries.** Resend receives the stable per-row Message-ID as its `Idempotency-Key`. Its documented deduplication window is 24 hours; PostgreSQL's sent/uncertain-delivery state remains the application's durable protection. A successful API response means provider acceptance, not proof that a recipient received the email.

## Deployment configuration

On Vercel, set server-side `BACKEND_API_ORIGIN` to the Render origin and leave
`NEXT_PUBLIC_API_URL` empty. Next.js proxies `/api/*` through the frontend
hostname, keeping sign-in cookies on the same site. Set backend `FRONTEND_URL`
to the public frontend URL and `GOOGLE_CALLBACK_URL` to that frontend URL plus
`/api/auth/google/callback`; register the exact callback in Google Cloud.
Local development can keep `NEXT_PUBLIC_API_URL=http://localhost:5000`.
Credentials stay in the backend hosting environment, never browser variables.

The existing Render service uses `NPM_CONFIG_WORKSPACE=backend` so its npm install,
build, and start commands select the API workspace. Its production build excludes
test files; CI still checks and runs the full test suite. The PostgreSQL driver
is unchanged, with a pooled Neon URL and certificate verification enabled.

### Resend on Render Free

[Render Free blocks outbound SMTP ports 25, 465, and 587](https://render.com/docs/free).
Use the HTTPS integration for this hosting plan:

```dotenv
MAIL_PROVIDER=resend
RESEND_API_KEY=replace_with_a_sending_only_key
SMTP_FROM_NAME=Reach-Inbox
SMTP_FROM_EMAIL=verified-sender@your-domain.example
```

Create a sending-only key in [Resend](https://resend.com/api-keys) and verify your
sending domain before sending to general recipients. `onboarding@resend.dev`
is restricted to account-owner testing. No API key belongs in `NEXT_PUBLIC_*`
variables. [Provider quotas](https://resend.com/pricing) apply separately from
the app's sender limits; no paid plan or transactional overages are required.
HTTPS delivery never silently falls back to Ethereal after a provider failure.

Resend mode uses one verified From address and each selected sender's Reply-To;
it does not create a separate mailbox per sender. SMTP mode retains the existing
per-sender Ethereal behavior. Preview links exist only for Ethereal, not Resend.

The API process must stay awake while a scheduled job is due. A free host that
sleeps can send late after waking. `/api/ping` avoids database/Redis activity;
it does not guarantee uninterrupted worker availability.

## Checks

```sh
npm run build --workspaces
npm run typecheck
npm run lint
npm test
```

`npm test` skips infrastructure tests unless `RUN_INTEGRATION_TESTS=1` is set.
The full suite uses disposable PostgreSQL, Redis, and Mailpit containers and
also tests the HTTPS provider boundary with a local HTTP server.

Pre-deployment checks: **49 tests passed** with **88.56% statement coverage**,
backend/frontend type checks and production builds passed, and lint passed with
migration warnings. The real SMTP capture saw exactly one message after a
duplicate schedule request; the HTTPS queue test survived a simulated 429 and
retried with the same key. A separately approved real Resend verification email
was accepted and shown as **Delivered** in the provider dashboard. A subsequent
approved test from the actual hosted UI completed the entire live worker flow
and was reported **Opened** by Resend. General-recipient sending still needs
domain verification. [Deployment and CI evidence](docs/deployment-preparation.md).

The dependency audit has no high or critical findings; three moderate findings
remain in the BullMQ/cron-parser/semver dependency chain. React 18 deprecation
and React Compiler migration lint warnings remain documented in the
[pre-deployment record](docs/deployment-preparation.md).

[Architecture notes and interview questions](docs/notes/009-architecture.md)

[HTTPS delivery notes and interview questions](docs/notes/012-deployment-preparation.md)

## Performance

| Local benchmark | Result |
| --- | ---: |
| Schedule 100 recipients | 11.622255851407363 requests/s |
| Scheduling latency, p95 | 437.070005 ms |
| Deliver 600 messages with four workers | 113.56059205193202 emails/s |

[Benchmark setup, one- and two-worker results, and metrics](docs/perf.md) · [Delivery reliability notes](docs/notes/011-reliability.md)

The historical restart benchmark delivered all 240 recipients after SIGTERM and
after a hard kill. Its pre-fix SMTP sink observed one duplicate in the hard-kill
run. The subsequent interrupted-send fix marks that ambiguity for review instead
of automatically resending; the regression test passes in the current suite.
