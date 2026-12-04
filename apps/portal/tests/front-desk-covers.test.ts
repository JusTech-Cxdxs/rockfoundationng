/**
 * Front Desk runs the whole job (trial edition): it may do or skip every
 * workshop step, even while the Workshop Supervisor and Technician roles are
 * on. A step that is someone else's asks for a reason and is recorded as
 * "Done by Front Desk on behalf of the <role>". The rules are pure; the
 * server wiring is checked on the source, like the other coverage tests.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JobCardStatus } from '@ejo/database';
import { checkReason, coverLabel, onBehalfLine, ownsStep, statusStepRole, REASON_MAX } from '../lib/workshop/on-behalf';
import { getSelectableJobCardStatuses, needsOnBehalf, type JobCardRoleContext } from '../lib/job-card-status-rules';
import { financeOn } from '../lib/modules';

const ROOT = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const fn = (src: string, name: string) => {
  const i = src.search(new RegExp(`(export )?async function ${name}\\(`));
  assert.ok(i >= 0, `${name} exists`);
  const next = src.indexOf('\nexport ', i + 10);
  return src.slice(i, next === -1 ? undefined : next);
};

const S = (s: string) => s as JobCardStatus;
const nobody: JobCardRoleContext = { isMasterAdmin: false, isSupervisor: false, isAssignedTechnician: false, isEligibleManager: false };
const frontDesk: JobCardRoleContext = { ...nobody, mayCover: true };
const supervisor: JobCardRoleContext = { ...nobody, isSupervisor: true };
const technician: JobCardRoleContext = { ...nobody, isAssignedTechnician: true };

test('Front Desk can take every step of the job, from start to check-out', () => {
  const steps: [string, string][] = [
    ['IN_PROGRESS', 'AWAITING_PARTS'],
    ['AWAITING_PARTS', 'IN_PROGRESS'],
    ['IN_PROGRESS', 'QUALITY_CHECK'],
    ['QUALITY_CHECK', 'COMPLETED'],
    ['QUALITY_CHECK', 'IN_PROGRESS'],
    ['COMPLETED', 'READY_FOR_COLLECTION'],
    ['READY_FOR_COLLECTION', 'IN_PROGRESS'],
    ['CLOSED', 'CHECKED_OUT'],
  ];
  if (!financeOn()) steps.push(['CHECKED_IN', 'IN_PROGRESS']);
  for (const [from, to] of steps) {
    assert.ok(getSelectableJobCardStatuses(S(from), frontDesk).includes(S(to)), `${from} → ${to}`);
  }
  // Without the cover, a stranger to the job can do none of them.
  for (const [from] of steps) {
    assert.deepEqual(getSelectableJobCardStatuses(S(from), nobody), [], from);
  }
});

test('a step that is someone else’s needs a reason; the person’s own step and check-out never do', () => {
  assert.equal(needsOnBehalf(S('IN_PROGRESS'), S('QUALITY_CHECK'), frontDesk), true);
  assert.equal(needsOnBehalf(S('QUALITY_CHECK'), S('COMPLETED'), frontDesk), true);
  assert.equal(needsOnBehalf(S('COMPLETED'), S('READY_FOR_COLLECTION'), frontDesk), true);
  // Check-out is Front Desk's own step.
  assert.equal(needsOnBehalf(S('CLOSED'), S('CHECKED_OUT'), frontDesk), false);
  // Front Desk that is this job's supervisor (the supervisor role is off) acts as itself.
  assert.equal(needsOnBehalf(S('QUALITY_CHECK'), S('COMPLETED'), { ...frontDesk, isSupervisor: true }), false);
  // The supervisor and the technician never cover.
  assert.equal(needsOnBehalf(S('QUALITY_CHECK'), S('COMPLETED'), supervisor), false);
  assert.equal(needsOnBehalf(S('IN_PROGRESS'), S('QUALITY_CHECK'), technician), false);
  // The Owner signs off as itself; the technician's day-to-day move is covered.
  const owner = { ...frontDesk, isEligibleManager: true };
  assert.equal(needsOnBehalf(S('QUALITY_CHECK'), S('COMPLETED'), owner), false);
  assert.equal(needsOnBehalf(S('IN_PROGRESS'), S('QUALITY_CHECK'), owner), true);
  // The Platform Administrator is never asked.
  assert.equal(needsOnBehalf(S('IN_PROGRESS'), S('QUALITY_CHECK'), { ...frontDesk, isMasterAdmin: true }), false);
});

test('the technician still cannot sign off its own work', () => {
  assert.equal(getSelectableJobCardStatuses(S('QUALITY_CHECK'), technician).includes(S('COMPLETED')), false);
});

test('whose step it is: sign-off is the supervisor’s; day-to-day is the technician’s once one is assigned', () => {
  assert.equal(statusStepRole('QUALITY_CHECK', 'COMPLETED', true), 'Workshop Supervisor');
  assert.equal(statusStepRole('COMPLETED', 'READY_FOR_COLLECTION', true), 'Workshop Supervisor');
  assert.equal(statusStepRole('COMPLETED', 'IN_PROGRESS', true), 'Workshop Supervisor');
  assert.equal(statusStepRole('READY_FOR_COLLECTION', 'IN_PROGRESS', true), 'Workshop Supervisor');
  assert.equal(statusStepRole('IN_PROGRESS', 'QUALITY_CHECK', true), 'Technician');
  assert.equal(statusStepRole('QUALITY_CHECK', 'IN_PROGRESS', true), 'Technician');
  assert.equal(statusStepRole('IN_PROGRESS', 'QUALITY_CHECK', false), 'Workshop Supervisor');
});

test('the reason: required, trimmed, capped; the history line reads plainly', () => {
  assert.equal(checkReason('', 'Technician').ok, false);
  assert.equal(checkReason('  ok ', 'Technician').ok, false);
  const bad = checkReason(null, 'Workshop Supervisor');
  assert.ok(!bad.ok && bad.message.includes('on behalf of the Workshop Supervisor'));
  const good = checkReason('  technician   off today ', 'Technician');
  assert.ok(good.ok && good.reason === 'technician off today');
  const long = checkReason('x'.repeat(REASON_MAX + 50), 'Technician');
  assert.ok(long.ok && long.reason.length === REASON_MAX);

  assert.equal(
    onBehalfLine({ doneBy: 'Front Desk', ofRole: 'Technician', ofName: 'Tunde Ade', reason: 'off sick' }),
    'Done by Front Desk on behalf of the Technician (Tunde Ade) — off sick',
  );
  assert.equal(onBehalfLine({ doneBy: 'the Owner/GMD', ofRole: 'Workshop Supervisor', reason: 'away' }), 'Done by the Owner/GMD on behalf of the Workshop Supervisor — away');
  assert.equal(onBehalfLine(null), null);
  assert.equal(onBehalfLine({ reason: 'no role' }), null);
  assert.equal(coverLabel(['front-desk']), 'Front Desk');
  assert.equal(coverLabel(['owner']), 'the Owner/GMD');
  assert.equal(ownsStep('u1', [null, 'u1']), true);
  assert.equal(ownsStep('u1', [null, undefined]), false);
});

test('server: every step the supervisor or technician owns accepts Front Desk with a reason, and records it', () => {
  const src = read('lib/actions/workshop.ts');
  for (const name of ['approveJobCard', 'rejectJobCard', 'assignTechnician']) {
    assert.match(fn(src, name), /asSupervisorOrCover\(/, `${name} lets Front Desk cover the supervisor`);
  }
  for (const name of ['acceptTechnicianAssignment', 'rejectTechnicianAssignment']) {
    assert.match(fn(src, name), /asTechnicianOrCover\(/, `${name} lets Front Desk cover the technician`);
  }
  const status = fn(src, 'updateJobCardStatus');
  assert.match(status, /mayCover: Boolean\(await coverLabelFor\(/);
  assert.match(status, /needsOnBehalf\(/);
  assert.match(status, /onBehalf/);
  const cover = fn(src, 'coverStep');
  assert.match(cover, /checkReason\(/, 'a reason is required');
  // Changing a supervisor already set is no longer for the Platform Administrator only.
  const reassign = fn(src, 'reassignSupervisor');
  assert.match(reassign, /coverLabelFor\(jobCard\.branchId\)/);
  assert.match(reassign, /checkReason\(reason, 'Workshop Supervisor'\)/);
  // The inspection: start on behalf, skip with a reason.
  const insp = read('lib/actions/vehicle-inspection.ts');
  assert.match(insp, /inspectionOnBehalf\(/);
  assert.match(insp, /Give a short reason for skipping the inspection/);
});

test('closing at the desk: operations edition only, Front Desk or the Owner, from Ready for Collection, recorded as an approved close', () => {
  const src = read('lib/actions/workshop.ts');
  const close = fn(src, 'closeJobCardDirectly');
  assert.match(close, /if \(financeOn\(\)\)/);
  assert.match(close, /coverLabelFor\(jobCard\.branchId\)/);
  assert.match(close, /status: JobCardStatus\.READY_FOR_COLLECTION/);
  assert.match(close, /closeRequest\.create\(/);
  assert.match(close, /status: 'APPROVED'/);
  assert.match(close, /withdrawOpenSourcing\(/);
  assert.match(close, /notifyJobCardClosed\(/);
  assert.match(fn(src, 'approveCloseRequest'), /notifyJobCardClosed\(/, 'the Owner’s close sends the same emails');
});

test('the Job Card history shows who covered and why', () => {
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /onBehalfLine\(meta\.onBehalf/);
  assert.match(page, /closedAtDesk === true/);
});

test('no step in the job flow is for the Platform Administrator alone', () => {
  const catalogue = read('lib/authz/catalogue.ts');
  assert.doesNotMatch(catalogue, /Change a job's supervisor after it has been set/);
});
