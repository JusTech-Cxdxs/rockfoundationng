/**
 * The Job Card, its flow and its inspection (operations-only edition), as the
 * testers found them: every step recorded for the right person, history that
 * says for whom, workshop staff only on a job, no money talk, links only to
 * pages the role may open. The rules are pure; the server and page wiring is
 * checked on the source, like the other coverage tests.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { flowBadgeLabel, flowSteps } from '../lib/job-flow';
import { isWorkshopDepartment, jobPersonKinds, peopleRolesText } from '../lib/workshop/job-people';
import { partNeededLine, peopleSetLine } from '../lib/workshop/history';
import { outcomeBadge, outcomeFilters, OUTCOME_FILTERS } from '../lib/visit-outcome';

const ROOT = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const fn = (src: string, name: string) => {
  const i = src.search(new RegExp(`(export )?(async )?function ${name}\\(`));
  assert.ok(i >= 0, `${name} exists`);
  const next = src.indexOf('\nexport ', i + 10);
  return src.slice(i, next === -1 ? undefined : next);
};

test('Ready for collection done at the desk for both: one reason, recorded against the technician’s step and the supervisor’s sign-off', () => {
  const src = fn(read('lib/actions/workshop.ts'), 'runJobFlowStep');
  assert.match(src, /const technicianReason = input\.technicianReason\?\.trim\(\) \|\| reason;/, 'one reason given covers both people');
  assert.match(src, /statusStepRole\(from, to, Boolean\(job\.assignedTechnicianId\)\) === 'Technician' \? technicianReason : reason/);
  assert.match(src, /reasonFor\(from, to\)/, 'each hop is recorded with the reason given for its own person');
  assert.doesNotMatch(src, /moveJobCardStatus\(jobCardId, to, undefined, undefined, reason,/, 'no hop borrows the supervisor’s reason');
  assert.match(read('lib/actions/workshop-form-handlers.ts'), /technicianReason: str\(formData, 'technicianReason'\)/);
  const panel = read('components/JobFlowPanel.tsx');
  assert.doesNotMatch(panel, /name="technicianReason"/, 'one reason box, not two');
  assert.match(panel, /\[S === 'IN_PROGRESS' \? p\.behalf\.technician : null, p\.behalf\.signOff\]\.filter\(Boolean\)\.join\(' and '\)/);
  // The page asks only where the server asks (needsOnBehalf), labelled for whom.
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /asksReason\('IN_PROGRESS', 'QUALITY_CHECK'\) \? whose\('Technician', tech\)/);
  assert.match(page, /asksReason\('QUALITY_CHECK', 'COMPLETED'\) \? whose\('Workshop Supervisor', sup\)/);
});

test('the parts link goes to the parts-needed list on the page', () => {
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /id="parts-needed"/);
  assert.match(page, /partsHref=\{mayViewParts \? '#parts-needed' : null\}/);
  assert.doesNotMatch(read('components/JobFlowPanel.tsx'), /#operations-links/);
});

test('the inspection: Complete saves the checklist first; Cancel asks first and is never offered once complete', () => {
  const handlers = read('lib/actions/vehicle-inspection-form-handlers.ts');
  const complete = fn(handlers, 'completeVehicleInspectionFormAction');
  assert.ok(complete.indexOf('updateInspectionItems(') >= 0 && complete.indexOf('updateInspectionItems(') < complete.indexOf('completeVehicleInspection('), 'saved before completing');
  assert.match(fn(handlers, 'cancelVehicleInspectionFormAction'), /str\(formData, 'confirm'\) !== 'yes'/);
  const actions = read('lib/actions/vehicle-inspection.ts');
  assert.match(fn(actions, 'cancelVehicleInspection'), /inspection\.status === 'COMPLETED'/);
  assert.match(fn(actions, 'completeVehicleInspection'), /inspectionOnBehalf\(/, 'completed for someone else says so');
  const ws = read('components/InspectionWorkspace.tsx');
  assert.match(ws, /formAction=\{completeVehicleInspectionFormAction\}/);
  assert.match(ws, /!isCompleted && !finished \?/);
  assert.match(ws, /name="confirm" value="yes" required/);
  // One way back to the Job Card, and no estimate talk.
  assert.doesNotMatch(ws, /estimate/i);
  assert.match(read('app/(app)/workshop/job-cards/[id]/inspection/page.tsx'), /label="Back to the Job Card"/);
});

test('the inspection email speaks of the estimate only with Money on', () => {
  const src = read('lib/actions/vehicle-inspection.ts');
  assert.match(src, /financeOn\(\) \? 'The findings are recorded — the estimate can now be prepared\.' : 'The findings are recorded on the Job Card\.'/);
});

test('history says for whom: people set, parts added', () => {
  assert.equal(peopleSetLine({ supervisor: 'Ada Obi', technician: 'Musa Bello' }), 'Supervisor: Ada Obi; Technician: Musa Bello');
  assert.equal(peopleSetLine({ supervisor: null, technician: 'Musa Bello', previousSupervisorId: 'u1' }), 'Supervisor: removed; Technician: Musa Bello');
  assert.equal(peopleSetLine({}), 'Supervisor: nobody; Technician: nobody');
  assert.equal(partNeededLine({ part: 'Front brake pads', quantity: 2 }), 'Front brake pads × 2');
  assert.equal(
    partNeededLine({ part: 'Oil filter', quantity: '1', addedFor: { by: 'Front Desk', ofRole: 'Technician', ofName: 'Musa Bello' } }),
    'Oil filter × 1 · added by Front Desk for the Technician (Musa Bello)',
  );
  assert.equal(partNeededLine({}), null);
  assert.match(read('lib/actions/job-card-ops.ts'), /addedFor/);
});

test('the setJobPeople email names only the roles the person holds', () => {
  assert.equal(peopleRolesText(false, true), 'technician');
  assert.equal(peopleRolesText(true, false), 'supervisor');
  assert.equal(peopleRolesText(true, true), 'supervisor and technician');
  const src = fn(read('lib/actions/workshop.ts'), 'setJobPeople');
  assert.match(src, /peopleRolesText\(person\.id === supervisor\?\.id, person\.id === technician\?\.id\)/);
  assert.doesNotMatch(src, /' as its supervisor' : ''\}\$\{/);
});

test('the supervisor and technician lists: workshop staff only', () => {
  assert.equal(isWorkshopDepartment('workshop'), true);
  assert.equal(isWorkshopDepartment('mechanical'), true);
  assert.equal(isWorkshopDepartment('finance', 'Accounts'), false);
  assert.deepEqual(jobPersonKinds({ departmentSlug: 'workshop', departmentName: 'Workshop', roleSlugs: [] }), { technician: true, supervisor: true });
  assert.deepEqual(jobPersonKinds({ departmentSlug: 'accounts', departmentName: 'Accounts', roleSlugs: ['accounts'] }), { technician: false, supervisor: false });
  assert.deepEqual(jobPersonKinds({ departmentSlug: 'management', departmentName: 'Management', roleSlugs: ['owner'] }), { technician: false, supervisor: false });
  assert.deepEqual(jobPersonKinds({ departmentSlug: 'front-office', departmentName: 'Front Office', roleSlugs: ['technician'] }), { technician: true, supervisor: false });
  assert.deepEqual(jobPersonKinds({ departmentSlug: null, departmentName: null, roleSlugs: ['security'] }), { technician: false, supervisor: false });
  assert.deepEqual(jobPersonKinds({ departmentSlug: null, departmentName: null, roleSlugs: ['workshop-supervisor'] }), { technician: false, supervisor: true });
  // The server refuses anyone else, except whoever is already on the job.
  assert.match(fn(read('lib/actions/workshop.ts'), 'setJobPeople'), /id !== current && !kinds\[as\]/);
});

test('the badge names the flow’s step (operations-only edition)', () => {
  assert.equal(flowBadgeLabel({ status: 'CHECKED_IN', inspection: null }), 'Inspection');
  assert.equal(flowBadgeLabel({ status: 'CHECKED_IN', inspection: { status: 'SKIPPED' } }), 'Parts needed');
  assert.equal(flowBadgeLabel({ status: 'AWAITING_PARTS' }), 'Parts needed');
  assert.equal(flowBadgeLabel({ status: 'COMPLETED' }), 'Work in progress: finished');
  assert.equal(flowBadgeLabel({ status: 'READY_FOR_COLLECTION' }), 'Ready for collection');
  assert.equal(flowBadgeLabel({ status: 'CLOSED' }), 'Closed: waiting to be collected');
  assert.equal(flowBadgeLabel({ status: 'CHECKED_OUT' }), 'Collected and closed');
  assert.equal(flowBadgeLabel({ status: 'CANCELLED' }), 'Cancelled');
});

test('no money talk without Money: outcome chips, the reminder, estimate lines', () => {
  assert.equal(outcomeBadge('CANCELLED_AWAITING_HANDBACK', 'NOTHING_PAID', false)?.label, 'Cancelled — awaiting hand-back');
  assert.equal(outcomeBadge('CANCELLED_AWAITING_HANDBACK', 'NOTHING_PAID', true)?.label, 'Cancelled — awaiting hand-back · nothing paid');
  assert.deepEqual(outcomeFilters(false).map((f) => f.key), ['completed', 'cancelled', 'cancelled_awaiting']);
  assert.equal(outcomeFilters(true).length, OUTCOME_FILTERS.length);
  const src = read('lib/actions/workshop.ts');
  for (const name of ['sendApprovalReminder', 'addEstimateLineItem', 'submitEstimateForValidation']) {
    assert.match(fn(src, name), /requireMoney\(\);/, `${name} is refused without Money`);
  }
  const custody = read('app/(app)/workshop/custody/page.tsx');
  assert.match(custody, /MONEY_ON && canNotify && entry\.reminder\?\.dueNow/);
  assert.match(read('lib/workshop/demo/load.ts'), /financeOn\(\) \? 'Approved; the deposit is refunded where one was paid\.'/);
});

test('links only to pages the role may open; technicians see no customer contact', () => {
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /mayOpen\('\/workshop\/job-cards'\)/);
  assert.match(page, /mayOpen\(vehicleHref\)/);
  assert.match(page, /mayOpen\(inspectionHref\)/);
  assert.match(page, /jobCard\.customer\.address && !hideCustomerContact/);
  assert.match(read('app/(app)/workshop/job-cards/page.tsx'), /mayOpenVehicles \?/);
  const contact = read('lib/workshop/customer-contact.ts');
  assert.match(contact, /roleSlugs\.includes\('technician'\)/);
  for (const f of ['app/print/job-cards/[id]/page.tsx', 'app/print/vehicle-inspections/[id]/page.tsx']) assert.match(read(f), /hidesCustomerContact\(\)/, f);
});

test('the Job Card prints at any stage in this edition; the printout names who really did it', () => {
  const print = read('app/print/job-cards/[id]/page.tsx');
  assert.match(print, /if \(FIN && jobCard\.status !== 'CHECKED_OUT'\) notFound\(\);/);
  assert.match(print, /moveTo\('CHECKED_OUT'\)/);
  assert.match(print, /\{FIN && jobCard\.approvedBy \?/);
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /const mayPrint = \(FINANCE_ON \? isCheckedOut : true\) && mayOpen\(printHref\);/);
  // The gate pass opens by the Job Card's id too, for whoever may see that Job Card.
  assert.match(read('app/print/vehicle-exit/[id]/page.tsx'), /where: \{ jobCardId: id \}/);
  assert.match(read('app/print/vehicle-inspections/[id]/page.tsx'), /for the \$\{String\(forWhom\.ofRole\)\}/);
});

test('no acceptance status and no Request close for those who close (operations-only edition)', () => {
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /jobCard\.technicianAcceptanceStatus && !opsFlow/);
  assert.match(page, /\(isCreator \|\| isApprover\) && !mayCover && !isMasterAdmin/);
  assert.match(page, /data-testid="cancellation-pending"/);
});

test('the stepper agrees with the badge: closed but not collected is still the last step, and a job past the inspection without one shows it skipped', () => {
  const state = (status: string, key: string, extra: Record<string, unknown> = {}) => flowSteps({ status, ...extra }).find((s) => s.key === key)?.state;
  assert.equal(flowBadgeLabel({ status: 'CLOSED' }), 'Closed: waiting to be collected');
  assert.equal(state('CLOSED', 'closed'), 'current');
  assert.equal(state('CHECKED_OUT', 'closed'), 'done');
  assert.equal(state('IN_PROGRESS', 'inspection'), 'skipped');
  assert.equal(state('IN_PROGRESS', 'inspection', { inspection: { status: 'COMPLETED' } }), 'done');
  const page = read('app/(app)/workshop/job-cards/[id]/page.tsx');
  assert.match(page, /\{!inspection \? \(inspectionPassedBy \? 'Skipped' : 'Not started'\)/);
});
