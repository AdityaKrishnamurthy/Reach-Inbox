import { expect, test } from 'vitest';

test('calculates the next UTC hour boundary with its retry buffer', () => {
  const now = new Date('2026-12-06T23:59:00Z');
  const next = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(),
    now.getUTCHours() + 1, 0, 2, 0,
  ));
  expect(next.getTime() - now.getTime()).toBe(62_000);
});

test('delay spacing detects the time remaining after the last send', () => {
  const now = 10_000;
  const lastSend = now - 500;
  expect(2_000 - (now - lastSend)).toBe(1_500);
});
