import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';

export const options = {
  vus: 4,
  duration: '15s',
  thresholds: { http_req_failed: ['rate==0'], checks: ['rate==1'] },
};

export default function () {
  const tag = `k6-${exec.scenario.iterationInTest}`;
  const recipients = Array.from({ length: 100 }, (_, i) => `${tag}-${i}@example.test`).join('\n');
  const response = http.post(`${__ENV.API_URL}/api/schedules`, JSON.stringify({
    recipients,
    subject: 'Scheduling benchmark',
    body: '<p>Benchmark only</p>',
    startAt: new Date(Date.now() + 3_600_000).toISOString(),
    delayMs: 1,
    hourlyLimit: 10000,
  }), {
    headers: { 'Content-Type': 'application/json', Cookie: __ENV.LOADTEST_COOKIE },
  });
  check(response, { 'scheduled 100 recipients': (r) => r.status === 201 && r.json('scheduledCount') === 100 });
}

export function handleSummary(data) {
  const requests = data.metrics.http_reqs.values;
  return { stdout: JSON.stringify({
    requests: requests.count,
    requestsPerSecond: requests.rate,
    p95Ms: data.metrics.http_req_duration.values['p(95)'],
    failedRate: data.metrics.http_req_failed.values.rate,
  }) + '\n' };
}
