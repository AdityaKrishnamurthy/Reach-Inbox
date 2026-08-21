# Reliable scheduled delivery

Separating the HTTP API from the worker lets each process scale on its own. Every worker still shares the queue, sender quota, and canonical delivery state. The API can also run the worker in-process for smaller deployments.

Transient SMTP errors retry with exponential backoff. Permanent SMTP rejections bypass retries. After the final failed attempt, the dashboard shows the last error and lets the user retry explicitly. A failed SMTP connection does not create a synthetic delivery receipt.

On SIGTERM, the worker closes job intake and waits for active work, then closes Redis and PostgreSQL. A hard kill leaves claimed jobs subject to BullMQ's stalled-job recovery. A send accepted by SMTP immediately before a crash and before PostgreSQL records it remains ambiguous.

## Interview questions

1. Why can a worker restart recover jobs while a producer restart needs reconciliation?
2. Which failures should use exponential backoff and which should fail immediately?
3. What should the dashboard display when a recipient exhausts every retry?
4. Which resources must close after an in-flight send finishes on SIGTERM?
5. Why can worker throughput improve less than linearly even after adding workers?
