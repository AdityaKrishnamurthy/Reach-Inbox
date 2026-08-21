// Worker throughput: schedules EMAILS sends with 1 ms spacing by default,
// then waits until every row is sent or failed and reports emails/second
// from the first to the last sent_at. Start the API and the number of
// workers you want to measure before running it.
//   EMAILS=2000 node loadtest/throughput.mjs
import { connect, recipients, schedule, sessionCookie } from './common.mjs';

const total = Number(process.env.EMAILS || 2000);
const delayMs = Number(process.env.DELAY_MS || 1);
const timeoutMs = Number(process.env.TIMEOUT_MS || 600000);
const client = await connect();
const cookie = await sessionCookie(client);
const tag = process.env.BATCH_TAG || `tp${Date.now()}`;
const campaigns = [];
for (let sent = 0; sent < total; sent += 5000) {
  const size = Math.min(5000, total - sent);
  const result = await schedule(cookie, {
    recipients: recipients(size, `${tag}-${sent}`), delayMs, hourlyLimit: 10000,
  });
  campaigns.push(result.campaignId);
}

const started = Date.now();
let row;
do {
  await new Promise((resolve) => setTimeout(resolve, 500));
  ({ rows: [row] } = await client.query(`
    SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent,
           count(*) FILTER (WHERE status = 'failed')::int AS failed,
           extract(epoch FROM max(sent_at) - min(sent_at)) AS seconds
    FROM scheduled_emails WHERE campaign_id = ANY($1)`, [campaigns]));
} while (row.sent + row.failed < total && Date.now() - started < timeoutMs);

const seconds = Number(row.seconds);
console.log(JSON.stringify({
  tag, emails: total, sent: row.sent, failed: row.failed, seconds,
  emailsPerSecond: seconds > 0 ? row.sent / seconds : null,
}));
await client.end();
process.exit(row.sent === total ? 0 : 1);
