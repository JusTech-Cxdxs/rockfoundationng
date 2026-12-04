/**
 * Booking a visit: a time already too soon today is never offered, so the
 * form cannot hand the customer a time the server then refuses.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appointmentSettings, slotProblem } from '@ejo/utils/appointments';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

test('at 06:19 in Lagos, today offers only the times far enough ahead', () => {
  const s = appointmentSettings(null);
  const now = new Date('2026-12-04T05:19:00Z'); // Friday 04/12/2026, 06:19 in Lagos
  const today = '2026-12-04';
  const open = s.slots.filter((slot) => slotProblem(s, 'SERVICE', today, slot, now) === null);
  for (const slot of open) assert.ok(new Date(`${today}T${slot}:00+01:00`).getTime() - now.getTime() >= s.minHoursNotice * 3_600_000, slot);
  assert.ok(open.length < s.slots.length || s.minHoursNotice === 0);
});

test('the booking form lists the chosen day\'s open times, not every time', () => {
  assert.match(read('lib/booking.ts'), /slots: settings\.slots\.filter\(\(slot\) => slotProblem\(settings, jobType, d\.day, slot, now\) === null\)/);
  const form = read('components/BookingForm.tsx');
  assert.match(form, /const daySlots = days\.find\(\(d\) => d\.day === day\)\?\.slots \?\? slots;/);
  assert.match(form, /<select key=\{day\} name="slot"[^>]*defaultValue=\{daySlots\[0\]\}>\{daySlots\.map/);
});
