import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayKeyDate, lagosDate, lagosDateTime, lagosDayMonth, lagosTime, lagosWeekdayDate } from '@ejo/utils/dates';
import { formatDateOnly, formatDateShort, formatDateTime, formatDateTimeCompact, formatDayKey, formatDayMonth, formatTime, formatWeekdayDate } from '../lib/utils/format-date';
import { formatEmailDate, formatEmailDateTime } from '../lib/email-templates/layout';
import { formatLagos } from '../lib/reminders-rules';

// 23:30 UTC on 31 December is 00:30 on 1 January in Lagos (UTC+1).
const newYear = new Date('2026-12-31T23:30:00Z');
const afternoon = new Date('2026-12-04T13:05:00Z'); // 14:05 in Lagos

test('dates read DD/MM/YYYY in Lagos, across the UTC midnight boundary', () => {
  assert.equal(lagosDate(afternoon), '04/12/2026');
  assert.equal(lagosDate(newYear), '01/01/2027');
  assert.equal(lagosDate(new Date('2026-12-31T22:59:00Z')), '31/12/2026', 'still 23:59 on 31 December in Lagos');
  assert.equal(formatDateOnly(newYear), '01/01/2027');
  assert.equal(formatDateShort(newYear), '01/01/2027');
  assert.equal(formatEmailDate(newYear), '01/01/2027');
  assert.equal(lagosDate('2026-12-04T13:05:00Z'), '04/12/2026', 'an ISO string is read as the instant it names');
});

test('times read HH:mm, 24-hour, in Lagos', () => {
  assert.equal(lagosTime(afternoon), '14:05');
  assert.equal(lagosTime(newYear), '00:30', 'just after midnight is 00:30, never 12:30 am or 24:30');
  assert.equal(lagosTime(new Date('2026-12-04T08:07:00Z')), '09:07', 'a leading zero on the hour');
  assert.equal(formatTime(afternoon), '14:05');
  assert.doesNotMatch(lagosTime(afternoon), /am|pm/i);
});

test('date and time together: DD/MM/YYYY HH:mm', () => {
  assert.equal(lagosDateTime(afternoon), '04/12/2026 14:05');
  assert.equal(lagosDateTime(newYear), '01/01/2027 00:30');
  assert.equal(formatDateTime(afternoon), '04/12/2026 14:05');
  assert.equal(formatDateTimeCompact(afternoon), '04/12/2026 14:05');
  assert.equal(formatEmailDateTime(afternoon), '04/12/2026 14:05');
});

test('a sentence may keep the weekday; the date part is still DD/MM/YYYY', () => {
  assert.equal(lagosWeekdayDate(new Date('2026-12-11T10:00:00Z')), 'Friday 11/12/2026');
  assert.equal(lagosWeekdayDate(newYear), 'Friday 01/01/2027', 'the Lagos weekday, not the UTC one');
  assert.equal(formatWeekdayDate(afternoon, 'short'), 'Fri 04/12/2026');
  assert.equal(formatLagos(afternoon), 'Fri 04/12/2026 14:05');
});

test('tight spaces and day keys', () => {
  assert.equal(lagosDayMonth(newYear), '01/01');
  assert.equal(formatDayMonth(afternoon), '04/12');
  assert.equal(dayKeyDate('2026-12-04'), '04/12/2026');
  assert.equal(formatDayKey('2027-01-01'), '01/01/2027');
  assert.equal(dayKeyDate('not a day'), 'not a day');
});
