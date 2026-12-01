/**
 * Scheduling (lib/actions/scheduling.ts and friends): every member of staff
 * keeps a calendar; an aide books on an official's; no room and no host is
 * double-booked; reminders go out once, about an hour before; appointments
 * are separate from the workshop's customer bookings; and the demo has
 * appointments around today (lib/workshop/demo/meetings.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeSchedulingAnalytics, type SAppt } from '../lib/scheduling-analytics';
import { planStaffMeetings, workingDayFrom } from '../lib/workshop/demo/meetings';
import { ROLE_GRANTS, PERMISSIONS } from '../lib/authz/catalogue';
import { REFERENCE_TYPES } from '../lib/search-plan';
import { LOCKABLE } from '../lib/integrity-core';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const DAY = 86_400_000;

test('everyone keeps a calendar; the Owner and the Administrator manage rooms and aides; the Chairman only views', () => {
  assert.ok('schedule.view' in PERMISSIONS && 'schedule.manage' in PERMISSIONS);
  for (const [slug, g] of Object.entries(ROLE_GRANTS)) assert.ok(g['schedule.view'], `${slug} keeps a calendar`);
  for (const slug of ['owner', 'administrator']) assert.equal(ROLE_GRANTS[slug]!['schedule.manage'], 'ALL', slug);
  for (const slug of ['chairman', 'front-desk', 'workshop-supervisor', 'technician', 'store-keeper', 'accounts', 'security']) assert.equal(ROLE_GRANTS[slug]!['schedule.manage'], undefined, slug);
});

test('MTG numbers are found by the search and the record links; rooms can be locked', () => {
  const t = REFERENCE_TYPES.find((x) => x.prefix === 'MTG');
  assert.ok(t);
  assert.equal(t!.path('abc'), '/schedule/abc');
  assert.deepEqual(LOCKABLE.meetingRoom, { table: 'meeting_rooms', column: 'id' });
  assert.match(read('lib/actions/search.ts'), /prisma\.staffAppointment\.findMany/);
  assert.match(read('lib/record-resolver.ts'), /q\('MTG'/);
});

test('no double-booking: the room and the host are checked, then checked again under locks', () => {
  const src = read('lib/actions/scheduling.ts');
  assert.match(src, /async function assertNoClash[\s\S]{0,900}roomId[\s\S]{0,600}ownerId/);
  assert.match(src, /lockRows\(tx, 'meetingRoom'[\s\S]{0,80}lockRows\(tx, 'user'/, 'rooms first, then hosts: never a deadlock');
  for (const fn of ['createAppointment', 'updateAppointment']) {
    const i = src.indexOf(`export async function ${fn}(`);
    assert.match(src.slice(i, i + 2000), /bookExclusively\(/, `${fn} books under locks`);
  }
  // Only on a calendar the person keeps or books for; only the host, the booker, their aides or an admin change one.
  assert.match(src, /async function requireBookFor[\s\S]{0,200}owners\.some/);
  assert.match(src, /async function loadForChange[\s\S]{0,700}access\.isAdmin \|\| appt\.ownerId === user\.id \|\| appt\.createdById === user\.id/);
  // Ids from the browser: this organisation's room, customer, and that customer's vehicle.
  assert.match(src, /async function assertMine[\s\S]{0,1500}customerVehicle\.findFirst\(\{ where: \{ id: d\.vehicleId, customerId: d\.customerId!/);
  // Separate from the workshop's customer bookings.
  assert.doesNotMatch(src, /prisma\.appointment\./);
});

test('reminders go out once, about an hour before, claimed before sending', () => {
  const src = read('lib/staff-appointment-reminders.ts');
  assert.match(src, /reminderSentAt: null, startsAt: \{ gt: now, lte: new Date\(now\.getTime\(\) \+ 65 \* 60000\) \}/);
  assert.match(src, /updateMany\(\{ where: \{ id: a\.id, reminderSentAt: null \}/);
  assert.match(read('app/api/cron/reminders/route.ts'), /sendDueMeetingReminders\(\)/);
});

const appt = (over: Partial<SAppt>): SAppt => ({ id: 'a', number: 'MTG-2026-000001', title: 'T', status: 'SCHEDULED', startsAt: new Date(), endsAt: new Date(), roomId: null, roomName: null, location: 'Office', ownerId: 'u', ownerName: 'U', withCustomer: false, ...over });

test('the dashboard: today, waiting for an outcome, customers today, and the room grid', () => {
  const now = new Date('2026-12-01T10:00:00+01:00');
  const rooms = [{ id: 'r1', name: 'Boardroom', capacity: 10, isActive: true }];
  const a = computeSchedulingAnalytics({
    now,
    rooms,
    appts: [
      appt({ id: '1', startsAt: new Date('2026-12-01T08:15:00+01:00'), endsAt: new Date('2026-12-01T08:45:00+01:00'), roomId: 'r1' }),
      appt({ id: '2', startsAt: new Date('2026-12-01T11:00:00+01:00'), endsAt: new Date('2026-12-01T12:00:00+01:00'), roomId: 'r1', withCustomer: true }),
      appt({ id: '3', startsAt: new Date('2026-11-28T11:00:00+01:00'), endsAt: new Date('2026-11-28T12:00:00+01:00'), status: 'CANCELLED' }),
    ],
  });
  assert.equal(a.glance.today, 2);
  assert.equal(a.glance.withCustomersToday, 1);
  assert.equal(a.stats.awaitingOutcome, 1, 'the stand-up is over and has no outcome yet');
  assert.ok(a.actions.some((x) => /waiting for an outcome/.test(x.title)));
  assert.ok(a.actions.some((x) => /with a customer today/.test(x.title)));
  const row = a.grid.rows[0]!;
  assert.equal(row.slots.find((s) => s.hour === 8)!.busy?.id, '1');
  assert.equal(row.slots.find((s) => s.hour === 11)!.busy?.id, '2');
  assert.equal(row.slots.find((s) => s.hour === 14)!.busy, null);
});

test('the demo: rooms, the GMD\'s aides, and appointments before, today and after — working hours, no clashes', () => {
  const anchor = new Date('2026-12-01T10:00:00+01:00');
  const s = planStaffMeetings(anchor, { individualCustomer: 'customer.individual', individualVehicle: 'v1', fleetCustomer: 'customer.fleet', fleetVehicle: 'v2' });
  assert.equal(s.rooms.length, 2);
  assert.ok(s.delegates.some((d) => d.aideKey.startsWith('admin@') && d.ownerKey.startsWith('gmd@')));
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  const today = s.meetings.filter((m) => day(m.startsAt) === '2026-12-01');
  assert.ok(today.length >= 3, 'today has appointments');
  assert.ok(s.meetings.some((m) => m.startsAt < anchor && m.status === 'COMPLETED'));
  assert.ok(s.meetings.some((m) => m.status === 'NO_SHOW') && s.meetings.some((m) => m.status === 'CANCELLED'));
  assert.ok(s.meetings.some((m) => m.startsAt > anchor && m.status === 'SCHEDULED'));
  assert.ok(s.meetings.some((m) => m.customerKey && m.vehicleKey), 'one is about a customer\'s vehicle');
  assert.ok(s.meetings.some((m) => m.createdByKey !== m.ownerKey && m.ownerKey.startsWith('gmd@')), 'one booked on the GMD\'s behalf');
  for (const m of s.meetings) {
    const wd = new Date(`${day(m.startsAt)}T12:00:00+01:00`).getUTCDay();
    assert.ok(wd !== 0 && wd !== 6, `${m.title} is on a working day`);
    assert.ok(m.endsAt > m.startsAt);
    if (m.status === 'SCHEDULED') assert.ok(m.endsAt > anchor, `${m.title}: an open appointment is still to come or under way`);
  }
  // No room or host double-booked among the live ones.
  const live = s.meetings.filter((m) => m.status !== 'CANCELLED');
  for (const a of live) for (const b of live) {
    if (a === b || a.startsAt >= b.endsAt || b.startsAt >= a.endsAt) continue;
    assert.ok(!(a.roomKey && a.roomKey === b.roomKey), `${a.title} / ${b.title}: same room`);
    assert.notEqual(a.ownerKey, b.ownerKey, `${a.title} / ${b.title}: same host`);
  }
  assert.equal(workingDayFrom(new Date('2026-12-04T10:00:00+01:00'), 1), '2026-12-07', 'Friday + 1 working day = Monday');
  assert.ok(new Date(`${workingDayFrom(anchor, -10)}T12:00:00+01:00`).getTime() < anchor.getTime() - 9 * DAY);
});

test('Scheduling is in the menu near Reminders, in the brief, on the dashboard and in Enyo', () => {
  assert.match(read('components/Sidebar.tsx'), /'reminders', 'scheduling'/);
  assert.match(read('lib/brief/collect.ts'), /key: 'appointments'/);
  assert.match(read('lib/actions/dashboard.ts'), /getSchedulingDashboardItems\(\)/);
  assert.match(read('lib/enyo/tools/personal.ts'), /name: 'my_schedule'/);
  assert.match(read('lib/demo/pulse.ts'), /tx\.staffAppointment\.create/);
});
