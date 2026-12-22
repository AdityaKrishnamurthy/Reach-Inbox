# Preparing email delivery for hosting

The scheduler and the delivery transport solve different problems. PostgreSQL
persists intent and outcomes, Redis holds delayed jobs and sender counters, and
the worker asks a provider to accept each message. A correct queue cannot make
SMTP work on a host that blocks SMTP ports. Resend's HTTPS endpoint handles that
hosting constraint while preserving the existing queue and database model.

Each row supplies a stable Message-ID as the provider idempotency key. A
rate-limit or server response remains retryable; authentication and validation
errors fail visibly. A retry uses the same body and key. Resend deduplicates keys
for 24 hours, while the database remains the durable sent/uncertain state. The
worker's crash guard still applies; an ambiguous send is not automatically sent
again after a restart. Provider acceptance does not establish inbox delivery.

Resend sends from one verified address. Additional sender identities control
Reply-To and retain independent quotas, without claiming to create mailboxes.
The local SMTP mode still supports independent Ethereal inboxes or Mailpit.
TLS on port 465 and temporary Ethereal-account failures have regression tests.

Tests exercise a real HTTP API, PostgreSQL, Redis, BullMQ worker, and Mailpit
SMTP socket. The HTTPS boundary is captured by a local HTTP server that first
returns 429 and then accepts the retry. Separate provider verification used an
explicitly approved account-owner email and showed Delivered in Resend.

## Interview questions

1. Why can email work locally while the same SMTP settings time out on a free host?
2. Which idempotency protections persist longer than the provider's 24-hour window?
3. Why should HTTP 429 retry while HTTP 401 and 422 fail visibly?
4. What is the difference between provider acceptance and recipient delivery?
5. Why do multiple sender identities share a verified From address in HTTPS mode?
