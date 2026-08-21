# Scheduling and delivery benchmarks

Measured on Windows with Docker Desktop’s WSL 2 backend, an Intel Core i5-12500H (12 cores, 16 logical processors), and 16 virtual CPUs and 8,164,085,760 bytes of memory visible to Docker. The API and workers ran Node.js 24, PostgreSQL 16, Redis 7, and Mailpit 1.27.4. Each worker had concurrency 5.

## Scheduling API

k6 1.5.0 sent 100-recipient CSVs to `POST /api/schedules` with four virtual users for 15 seconds. Each campaign was scheduled an hour in the future so the test measured database and queue writes without SMTP traffic.

| Successful requests | Requests/s | p95 (ms) | Failure rate |
| ---: | ---: | ---: | ---: |
| 176 | 11.622255851407363 | 437.070005 | 0 |

## Delivery

Each run used one 600-recipient campaign, 1 ms minimum spacing, and a 10,000-per-hour sender cap. Throughput divides the sent count by the interval between the first and last database delivery timestamps. Mailpit captured 600 messages in each run.

| Workers | Sent | Failed | Elapsed (s) | Emails/s |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 600 | 0 | 6.572753 | 91.28594973826037 |
| 2 | 600 | 0 | 5.550014 | 108.10783540365844 |
| 4 | 600 | 0 | 5.283523 | 113.56059205193202 |

The sender, Redis, PostgreSQL, and SMTP sink were shared by all workers. A production SMTP provider will have its own limits and latency.

## Restart recovery

With four jobs active, SIGTERM let the worker drain and exit 0. The run sent all 240 rows, and Mailpit captured 240 messages for 240 unique recipients. In a separate test, SIGKILL exited 137 with four jobs active. After restart, PostgreSQL recorded 240 sends and zero failures, while Mailpit captured 241 messages for 240 unique recipients. The extra SMTP acceptance fell between delivery and the database update. Delivery across a hard kill therefore has at-least-once semantics.

## Reproduce in PowerShell

```powershell
$compose = @('--env-file','.env.example','-p','reach-bench','-f','docker-compose.yml','-f','loadtest/compose.yml','--profile','app')
docker compose @compose up -d --build --scale worker=4
Invoke-RestMethod http://127.0.0.1:55000/api/health
$env:API_URL = 'http://127.0.0.1:55000'
$env:DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:55432/email_scheduler'
$env:SESSION_SECRET = 'reach-local-loadtest-only'
$env:LOADTEST_COOKIE = node --input-type=module -e "import {connect,sessionCookie} from './loadtest/common.mjs'; const db=await connect(); console.log(await sessionCookie(db)); await db.end()"
Get-Content -Raw loadtest/schedule.js | docker run --rm -i --network reach-bench_default -e 'API_URL=http://api:5000' -e LOADTEST_COOKIE grafana/k6:1.5.0 run -
$env:EMAILS = '600'
foreach ($workers in 1, 2, 4) {
  docker compose @compose up -d --no-build --scale "worker=$workers"
  node loadtest/throughput.mjs
}
docker compose @compose down
Remove-Item Env:API_URL, Env:DATABASE_URL, Env:SESSION_SECRET, Env:LOADTEST_COOKIE, Env:EMAILS
```

Mailpit is available at <http://127.0.0.1:58025> while the stack runs. Start with an empty benchmark database or use a new Compose project between benchmark sessions so previous sends do not consume the test sender's current hourly allowance.

The API exposes `/metrics` with shared queue depth and its own scheduling counters. Each standalone worker exposes its send counters, latency histogram, and deferrals when `WORKER_METRICS_PORT` is enabled. Scrape each worker separately and aggregate the per-process counters in Prometheus. Keep worker metric ports on the private service network.
