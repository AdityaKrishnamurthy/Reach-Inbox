// Shared helpers for the load-test scripts: a database client, a signed
// session cookie for a dedicated load-test user, and recipient lists that
// only use the reserved example.test domain.
import pg from 'pg';
import jwt from 'jsonwebtoken';

export const API_URL = process.env.API_URL || 'http://localhost:5000';

export async function connect() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  return client;
}

export async function sessionCookie(client) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('Set SESSION_SECRET to the value the API uses.');
  const { rows: [user] } = await client.query(`
    INSERT INTO users (google_subject, name, email)
    VALUES ('loadtest', 'Load Test', 'loadtest@example.test')
    ON CONFLICT (google_subject) DO UPDATE SET name = EXCLUDED.name
    RETURNING id, email, name, avatar_url`);
  return `reachinbox_token=${jwt.sign(user, secret, { expiresIn: '2h' })}`;
}

export const recipients = (count, tag) =>
  Array.from({ length: count }, (_, i) => `${tag}-${i}@example.test`);

export async function schedule(cookie, body) {
  const response = await fetch(`${API_URL}/api/schedules`, {
    method: 'POST',
    headers: { cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject: 'Load test', body: '<p>Load test</p>', ...body }),
  });
  if (!response.ok) throw new Error(`Schedule failed: ${response.status} ${await response.text()}`);
  return response.json();
}
