/**
 * The customer portal and its emails write every date as DD/MM/YYYY and
 * every time as HH:mm (24-hour), in Lagos time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtDate, fmtDateTime, fmtShortDate, timeAgo } from '../lib/customer-portal/format';
import { formatEmailDate, formatEmailDateTime } from '../lib/email-templates/layout';

// 23:30 UTC on 31 December is 00:30 on 1 January in Lagos (UTC+1).
const newYear = new Date('2026-12-31T23:30:00Z');
const afternoon = new Date('2026-12-04T13:16:00Z'); // 14:16 in Lagos

test('customer portal dates: DD/MM/YYYY and DD/MM/YYYY HH:mm, in Lagos', () => {
  assert.equal(fmtDate(afternoon), '04/12/2026');
  assert.equal(fmtDate(newYear), '01/01/2027');
  assert.equal(fmtDate(null), '—');
  assert.equal(fmtDateTime(afternoon), '04/12/2026 14:16');
  assert.equal(fmtDateTime(newYear), '01/01/2027 00:30');
  assert.equal(fmtDateTime(undefined), '—');
  assert.equal(fmtShortDate(newYear), '01/01');
});

test('relative times stay relative; older ones fall back to DD/MM/YYYY', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  assert.equal(timeAgo(new Date(now.getTime() - 5 * 60_000), now), '5 min ago');
  assert.equal(timeAgo(new Date('2026-11-20T12:00:00Z'), now), '20/11/2026');
});

test('customer emails: the same formats', () => {
  assert.equal(formatEmailDate(newYear), '01/01/2027');
  assert.equal(formatEmailDateTime(afternoon), '04/12/2026 14:16');
  assert.doesNotMatch(formatEmailDateTime(newYear), /am|pm/i);
});
