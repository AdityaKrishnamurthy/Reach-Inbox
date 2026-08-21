# Scheduling architecture and restart recovery

The HTTP request creates one campaign and one row per distinct recipient in a PostgreSQL transaction. This database write gives the dashboard a durable schedule. The queue stores delayed jobs and can be rebuilt from pending rows if an enqueue is interrupted.

The API uses a client request key to avoid creating the same campaign twice. A recipient row has its own stable idempotency key. The worker checks delivery state before sending, and a completed status prevents future jobs from sending the same record again. An SMTP acceptance is independent of the database transaction, so a crash between acceptance and status persistence can leave delivery ambiguous.

Workers request permission from Redis before sending. The Lua script checks the sender's current counters and spacing together, which avoids two workers claiming the same slot at the same time. PostgreSQL stores the actual campaign and recipient state.

The development setup uses Ethereal SMTP for sandbox previews. Existing local databases can keep their old database name through `POSTGRES_DB` and `DATABASE_URL`. The new Compose default only applies when PostgreSQL initializes its data directory.

## Interview questions

1. What does PostgreSQL retain if Redis loses its queue data?
2. Why put a delayed job on the queue only after committing its recipient row?
3. What can the worker safely infer when SMTP accepted a message but the database status did not update?
4. Which race does an atomic Lua quota reservation prevent?
5. How would you distinguish a sandbox preview from a simulated send?
