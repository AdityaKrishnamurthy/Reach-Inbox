import { expect, test } from 'vitest';
import { RecipientParser } from '../utils/recipient.parser';

test('parses commas, newlines, and semicolons', () => {
  const parsed = RecipientParser.parse('alice@example.com, bob@example.com\ncharlie@example.com; david@example.com');
  expect(parsed.validEmails).toEqual([
    'alice@example.com', 'bob@example.com', 'charlie@example.com', 'david@example.com',
  ]);
});

test('normalizes case and deduplicates recipients', () => {
  const parsed = RecipientParser.parse(['Alice@Example.COM', 'alice@example.com', 'ALICE@EXAMPLE.COM', 'bob@test.com']);
  expect(parsed.validEmails).toEqual(['alice@example.com', 'bob@test.com']);
});

test('extracts addresses from display names and skips the CSV header', () => {
  const parsed = RecipientParser.parse('Email,Name\n"John Doe <john@example.test>"\n"Jane Doe <jane@example.test>"');
  expect(parsed.validEmails).toEqual(['john@example.test', 'jane@example.test']);
});

test('reports invalid recipient entries', () => {
  const parsed = RecipientParser.parse('not-an-email, valid@domain.com, @missinguser.com, user@.com');
  expect(parsed.validEmails).toEqual(['valid@domain.com']);
  expect(parsed.invalidEntries.length).toBeGreaterThanOrEqual(2);
});

test('extracts only the email column from CSV', () => {
  const parsed = RecipientParser.parse('Email,Name,Company\nalex.morgan@example.com,Alex Morgan,Acme Corp\nsarah.connor@example.com,Sarah Connor,Cyberdyne');
  expect(parsed.validEmails).toEqual(['alex.morgan@example.com', 'sarah.connor@example.com']);
  expect(parsed.invalidEntries).toEqual([]);
});

test('skips plain-text comment lines', () => {
  const parsed = RecipientParser.parse('# Recipient list\nemma.watson@example.com\nbruce.wayne@example.com');
  expect(parsed.validEmails).toEqual(['emma.watson@example.com', 'bruce.wayne@example.com']);
  expect(parsed.invalidEntries).toEqual([]);
});
