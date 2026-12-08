/**
 * The job's timeline on the Job Card: each step with its date and one line of
 * detail, top to bottom, and the action under the step the job is at.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { flowTimeline, type TimelineJob } from '../lib/job-flow';

const d = (s: string) => new Date(`${s}+01:00`);
const base: TimelineJob = { status: 'CHECKED_IN', createdAt: d('2026-12-01T09:00:00'), createdByName: 'Bola Desk', inspection: null, partsCount: 0 };
const step = (j: TimelineJob, key: string, opts?: { invoiceNumber?: boolean }) => flowTimeline(j, opts).find((s) => s.key === key)!;

test('check-in carries its date and who opened the job', () => {
  const s = step(base, 'check_in');
  assert.equal(s.state, 'done');
  assert.deepEqual(s.at, d('2026-12-01T09:00:00'));
  assert.equal(s.detail, 'Opened by Bola Desk');
});

test('the inspection: done by whom, or skipped with the reason', () => {
  const done = step({ ...base, inspection: { status: 'COMPLETED', completedAt: d('2026-12-01T10:00:00'), inspectedByName: 'Musa Tech' } }, 'inspection');
  assert.equal(done.state, 'done');
  assert.equal(done.detail, 'Done by Musa Tech');
  assert.deepEqual(done.at, d('2026-12-01T10:00:00'));
  const skipped = step({ ...base, inspection: { status: 'SKIPPED', skippedAt: d('2026-12-01T09:30:00'), skipReason: 'car wash only', inspectedByName: 'Bola Desk' } }, 'inspection');
  assert.equal(skipped.state, 'skipped');
  assert.equal(skipped.detail, 'Skipped: car wash only (Bola Desk)');
  const passed = step({ ...base, status: 'IN_PROGRESS', workStartedAt: d('2026-12-01T11:00:00') }, 'inspection');
  assert.equal(passed.state, 'skipped');
  assert.equal(passed.detail, 'The work started without an inspection (it can still be done)');
  assert.deepEqual(passed.at, d('2026-12-01T11:00:00'), 'dated when the work started');
  assert.equal(step(base, 'inspection').detail, 'Optional: do it, or skip it with a reason');
});

test('parts and work: what is listed, when the work started, paused for parts', () => {
  const working = { ...base, status: 'IN_PROGRESS', partsCount: 2, inspection: { status: 'SKIPPED' }, workStartedAt: d('2026-12-02T08:15:00') };
  assert.equal(step(working, 'parts').detail, '2 parts listed');
  assert.deepEqual(step({ ...working, partsListedAt: d('2026-12-02T08:00:00') }, 'parts').at, d('2026-12-02T08:00:00'), 'a finished parts step has the time the last part was listed');
  assert.equal(step(working, 'work').detail, 'Started');
  assert.deepEqual(step(working, 'work').at, d('2026-12-02T08:15:00'));
  const waiting = { ...working, status: 'AWAITING_PARTS', partsCount: 1 };
  assert.equal(step(waiting, 'parts').state, 'current');
  assert.equal(step(waiting, 'parts').detail, 'Waiting for parts (1 part listed)');
  // Started, then stopped for a part: the work step (still to come) says so, not a bare "Started".
  assert.equal(step(waiting, 'work').state, 'todo');
  assert.equal(step(waiting, 'work').detail, 'Started, now paused: waiting for parts');
});

test('finished work is already on Accounts\' list: the invoice step says Accounts can do it now', () => {
  const finished = { ...base, status: 'COMPLETED', inspection: { status: 'SKIPPED' }, workStartedAt: d('2026-12-02T08:15:00'), completedAt: d('2026-12-02T16:00:00') };
  assert.equal(step(finished, 'work').detail, 'Work finished');
  assert.equal(step(finished, 'invoice').state, 'todo');
  assert.equal(step(finished, 'invoice').detail, 'Accounts can put the QuickBooks invoice number on now');
});

test('ready to invoice: the number only for Accounts and the GMD; "Done in QuickBooks" for everyone else', () => {
  const ready = { ...base, status: 'READY_FOR_COLLECTION', completedAt: d('2026-12-03T12:00:00'), readyForCollectionAt: d('2026-12-03T12:00:00'), quickbooksInvoiceNo: 'INV-1042', quickbooksUpdatedAt: d('2026-12-03T15:00:00') };
  assert.equal(step(ready, 'invoice').state, 'done');
  assert.equal(step(ready, 'invoice').detail, 'Done in QuickBooks');
  assert.equal(step(ready, 'invoice', { invoiceNumber: true }).detail, 'QuickBooks invoice INV-1042');
  assert.deepEqual(step(ready, 'ready').at, d('2026-12-03T12:00:00'));
  const waiting = { ...ready, quickbooksInvoiceNo: null };
  assert.equal(step(waiting, 'invoice').state, 'current');
  assert.equal(step(waiting, 'invoice').detail, 'Waiting for Accounts (QuickBooks invoice number)');
  for (const s of flowTimeline(waiting)) assert.doesNotMatch(s.detail ?? '', /₦|amount|total/i, 'no amounts on the timeline');
});

test('collected: who took it and when; collected before Accounts finished shows the invoice step skipped', () => {
  const gone = { ...base, status: 'CHECKED_OUT', completedAt: d('2026-12-03T12:00:00'), checkedOutAt: d('2026-12-04T10:00:00'), collectedByName: 'Ada (driver)', quickbooksInvoiceNo: null };
  const closed = step(gone, 'closed');
  assert.equal(closed.state, 'done');
  assert.equal(closed.detail, 'Collected by Ada (driver)');
  assert.deepEqual(closed.at, d('2026-12-04T10:00:00'));
  assert.equal(step(gone, 'invoice').state, 'skipped');
  assert.equal(step(gone, 'invoice').detail, 'Collected before the QuickBooks invoice number was put on');
  // Ready for collection: a line either way (a date when it was marked ready).
  assert.equal(step(gone, 'ready').detail, 'Not marked ready before it left the workshop');
  assert.equal(step({ ...gone, readyForCollectionAt: d('2026-12-03T13:00:00') }, 'ready').detail, 'The vehicle was ready for the customer');
});

test('closed at the desk but not collected: never says "Collected"', () => {
  const desk = { ...base, status: 'CLOSED', completedAt: d('2026-12-03T12:00:00'), readyForCollectionAt: d('2026-12-03T13:00:00'), closedAt: d('2026-12-03T17:00:00'), quickbooksInvoiceNo: null };
  assert.equal(step(desk, 'invoice').state, 'skipped');
  assert.equal(step(desk, 'invoice').detail, 'Closed before the QuickBooks invoice number was put on');
  assert.equal(step(desk, 'closed').detail, 'Closed at the desk: waiting to be collected');
  for (const s of flowTimeline(desk)) assert.doesNotMatch(s.detail ?? '', /^Collected/, `${s.key}: ${s.detail}`);
});

test('the panel is a vertical timeline with the action under the current step', () => {
  const src = readFileSync(join(process.cwd(), 'components', 'JobFlowPanel.tsx'), 'utf8');
  assert.match(src, /data-testid="flow-timeline"/);
  assert.match(src, /\{here \? actions : null\}/);
  assert.match(src, /formatDateTime\(new Date\(s\.at\)\)/);
  assert.doesNotMatch(src, /lg:grid-cols-7/, 'not the old one-row strip');
});
