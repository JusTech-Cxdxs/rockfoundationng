/**
 * Authorization Catalogue: allowed AND denied cases for each of the seven
 * roles and every kind of scope (every path is tested, allowed and denied).
 * Pure: no database, no network. Run with `npm run test --workspace=apps/portal`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOffPermission } from '../lib/edition';
import {
  decide, scopeFor, effectiveRoles, isOptionalRole, isOwnerRole, PERMISSIONS, ROLE_GRANTS, ROLE_LABELS, ROLE_DESCRIPTIONS, PAGE_PERMISSIONS,
  CORE_ROLES, OPTIONAL_ROLES, OPTIONAL_ROLE_COVER, ANALYTICS_ACCESS_ROLE, PLATFORM_KEYS, STORE_COST_PERMISSIONS, APPROVAL_PERMISSIONS, type Principal, type PermissionKey,
} from '../lib/authz/catalogue';

const A = 'branch-a';
const B = 'branch-b';
const who = (roleSlugs: string[], extra: Partial<Principal> = {}): Principal => ({ userId: 'me', isSuperAdmin: false, roleSlugs, branchId: A, departmentId: 'dept-1', ...extra });
const yes = (p: Principal, k: PermissionKey, r?: Parameters<typeof decide>[2]) => assert.equal(decide(p, k, r).allowed, true, `${p.roleSlugs.join('+') || 'baseline'} should be allowed ${k}`);
const no = (p: Principal, k: PermissionKey, r?: Parameters<typeof decide>[2]) => assert.equal(decide(p, k, r).allowed, false, `${p.roleSlugs.join('+') || 'baseline'} should be refused ${k}`);
const ALL_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

/** A principal as lib/authz/server.ts builds it: optional roles switched off count for nothing; Front Desk gets the cover. */
const effective = (roleSlugs: string[], enabledOptional: readonly string[], extra: Partial<Principal> = {}): Principal => {
  const e = effectiveRoles(roleSlugs, enabledOptional);
  return who(e.roleSlugs, { extraGrants: e.cover, ...extra });
};

test('the roles: three always available, six optional (the Chairman too), and Analytics access given by the Owner', () => {
  assert.deepEqual([...CORE_ROLES], ['owner', 'administrator', 'front-desk']);
  assert.deepEqual([...OPTIONAL_ROLES], ['workshop-supervisor', 'technician', 'store-keeper', 'accounts', 'security', 'chairman']);
  assert.deepEqual(Object.keys(ROLE_GRANTS).sort(), [...CORE_ROLES, ...OPTIONAL_ROLES, ANALYTICS_ACCESS_ROLE].sort());
  for (const slug of Object.keys(ROLE_GRANTS)) {
    assert.ok(ROLE_LABELS[slug], `${slug} has a label`);
    assert.ok((ROLE_DESCRIPTIONS[slug] ?? '').length > 40, `${slug} has a plain description`);
  }
  assert.equal(isOptionalRole('technician'), true);
  assert.equal(isOptionalRole('owner'), false);
  assert.equal(isOptionalRole('front-desk'), false);
  assert.equal(isOptionalRole('chairman'), true);
  assert.equal(isOptionalRole('administrator'), false);
  assert.equal(isOwnerRole(['front-desk', 'owner']), true);
  assert.equal(isOwnerRole(['front-desk']), false);
});

test('the platform support account: the IT control room and system settings only, never the business', () => {
  const m = who([], { isSuperAdmin: true });
  for (const k of ALL_KEYS) {
    if (PLATFORM_KEYS.includes(k)) yes(m, k, { branchId: B });
    else no(m, k, { branchId: B });
  }
  for (const k of ['it.control_room.view', 'admin.settings.manage'] as PermissionKey[]) assert.ok(PLATFORM_KEYS.includes(k), k);
  for (const k of ['workshop.view', 'crm.view', 'admin.users.manage', 'analytics.operations.view', 'workshop.close.approve'] as PermissionKey[]) no(m, k, { branchId: A });
});

test('Owner / GMD: every permission, organisation-wide, approvals included', () => {
  const o = who(['owner']);
  for (const k of ALL_KEYS) yes(o, k, { branchId: B });
  for (const k of ['workshop.estimate.final_approve', 'workshop.close.approve', 'store.prs.approve_hod', 'store.cost.view', 'analytics.business.view'] as PermissionKey[]) assert.equal(scopeFor(o, k), 'ALL');
});

test('Cost prices, margins and profit: the Owner only', () => {
  assert.deepEqual(STORE_COST_PERMISSIONS, ['store.cost.view']);
  yes(who(['owner']), 'store.cost.view', { branchId: A });
  for (const slug of ['front-desk', 'workshop-supervisor', 'technician', 'store-keeper', 'accounts', 'security']) {
    no(who([slug]), 'store.cost.view', { branchId: A });
    no(who([slug]), 'analytics.business.view', { branchId: A });
  }
  // Not even through Front Desk's cover for a switched-off Store Keeper.
  no(effective(['front-desk'], []), 'store.cost.view', { branchId: A });
});

test('Front Desk: receives vehicles, opens jobs, prepares estimates, takes payments, in their branch only', () => {
  const f = who(['front-desk']);
  for (const k of ['workshop.job_card.create', 'workshop.customer.manage', 'workshop.customer.notify', 'workshop.estimate.edit', 'workshop.payment.record', 'crm.manage', 'support.tickets.manage', 'store.view'] as PermissionKey[]) {
    yes(f, k, { branchId: A });
    no(f, k, { branchId: B });
  }
  for (const k of ['workshop.estimate.final_approve', 'workshop.close.approve', 'workshop.refund.record', 'admin.users.manage', 'admin.roles.manage', 'audit.view', 'store.parts.manage', 'security.gate.operate'] as PermissionKey[]) no(f, k, { branchId: A });
});

test('Workshop Supervisor: only the jobs they supervise — assigns, inspects, checks estimates, never gives final approval or opens jobs', () => {
  const s = who(['workshop-supervisor']);
  for (const k of ['workshop.job_card.view', 'workshop.technician.assign', 'workshop.job.supervise', 'workshop.estimate.approve', 'workshop.inspection.perform', 'workshop.estimate.edit'] as PermissionKey[]) {
    assert.equal(scopeFor(s, k), 'ASSIGNED', k);
    yes(s, k, { branchId: A, assigneeIds: ['me'] });
    no(s, k, { branchId: A, assigneeIds: ['someone-else'] });
  }
  yes(s, 'store.prs.approve_hod', { branchId: A });
  no(s, 'store.prs.approve_hod', { branchId: B });
  for (const k of ['workshop.job_card.create', 'workshop.estimate.final_approve', 'workshop.close.approve', 'workshop.payment.record', 'store.prs.release'] as PermissionKey[]) no(s, k, { branchId: A });
});

test('Technician: sees and works only on jobs assigned to them', () => {
  const t = who(['technician']);
  assert.equal(scopeFor(t, 'workshop.job_card.view'), 'ASSIGNED');
  yes(t, 'workshop.job_card.view', { branchId: A, assigneeIds: ['me'] });
  no(t, 'workshop.job_card.view', { branchId: A, assigneeIds: ['someone-else'] });
  yes(t, 'workshop.job.work', { assigneeIds: [null, 'me'] });
  no(t, 'workshop.job.work', { assigneeIds: ['other'] });
  yes(t, 'workshop.estimate.edit', { assigneeIds: ['me'] });
  no(t, 'workshop.estimate.edit', { assigneeIds: ['other'] });
  for (const k of ['workshop.estimate.approve', 'workshop.technician.assign', 'workshop.job.supervise', 'workshop.job_card.create', 'workshop.payment.record', 'crm.view', 'analytics.inventory.view'] as PermissionKey[]) no(t, k, { branchId: A, assigneeIds: ['me'] });
});

test('Store Keeper: parts, goods received and issuing parts in their branch; selling prices only', () => {
  const s = who(['store-keeper']);
  for (const k of ['store.parts.manage', 'store.grn.record', 'store.prs.release', 'store.matching', 'store.view'] as PermissionKey[]) {
    yes(s, k, { branchId: A });
    no(s, k, { branchId: B });
  }
  for (const k of ['store.cost.view', 'store.prs.approve_hod', 'workshop.payment.record', 'workshop.job_card.create', 'analytics.inventory.view'] as PermissionKey[]) no(s, k, { branchId: A });
});

test('Accounts (operations-only edition): reads Job Cards and the parts they need, fills in the QuickBooks numbers; no customers, no exports, no workshop decisions', () => {
  const a = who(['accounts']);
  for (const k of ['workshop.quickbooks_ref.manage', 'workshop.parts_needed.view', 'workshop.job_card.view'] as PermissionKey[]) {
    yes(a, k, { branchId: A });
    no(a, k, { branchId: B });
  }
  for (const k of ['crm.view', 'dataexchange.export.run', 'dataexchange.export.sensitive', 'workshop.parts_needed.edit'] as PermissionKey[]) no(a, k, { branchId: A });
  // The money grants stay in the catalogue for when Money is switched back on; the edition refuses them now (lib/edition.ts).
  yes(a, 'workshop.payment.record', { branchId: A });
  assert.ok(isOffPermission('workshop.payment.record') && isOffPermission('money.statement.view') && isOffPermission('money.quickbooks.export'));
  for (const k of ['workshop.job_card.create', 'workshop.estimate.approve', 'workshop.estimate.final_approve', 'workshop.job.work', 'store.cost.view', 'store.parts.manage', 'security.view'] as PermissionKey[]) no(a, k, { branchId: A, assigneeIds: ['me'] });
  yes(a, 'workshop.job_card.view', { branchId: A });
});

test('Security: the gate only', () => {
  const s = who(['security']);
  yes(s, 'security.gate.operate', { branchId: A });
  no(s, 'security.gate.operate', { branchId: B });
  yes(s, 'security.view', { branchId: A });
  for (const k of ['workshop.job_card.view', 'workshop.payment.record', 'workshop.job_card.create', 'store.view', 'crm.view'] as PermissionKey[]) no(s, k, { branchId: A });
});

test('Nobody signed in has anything without a role', () => {
  const p = who([]);
  for (const k of ALL_KEYS) no(p, k, { branchId: A, assigneeIds: ['me'], ownerIds: ['me'] });
});

test('Optional roles: a role that is switched off counts for nothing', () => {
  for (const role of OPTIONAL_ROLES) {
    const off = effectiveRoles([role], []);
    assert.deepEqual(off.roleSlugs, [], `${role} off: the role is dropped`);
    assert.deepEqual(off.cover, {}, `${role} off: its holder gets no cover either`);
    assert.deepEqual(effectiveRoles([role], [role]).roleSlugs, [role], `${role} on: it counts`);
  }
  // The technician whose role is off cannot work on a job, even one assigned to them.
  no(effective(['technician'], []), 'workshop.job.work', { assigneeIds: ['me'] });
  yes(effective(['technician'], ['technician']), 'workshop.job.work', { assigneeIds: ['me'] });
  // Owner and Front Desk are always on.
  assert.deepEqual(effectiveRoles(['owner', 'front-desk'], []).roleSlugs, ['owner', 'front-desk']);
});

test('Optional roles: Front Desk covers the steps of exactly the roles that are off', () => {
  // Everything off: Front Desk gets every role's cover.
  const allOff = effectiveRoles(['front-desk'], []);
  for (const role of OPTIONAL_ROLES) for (const k of Object.keys(OPTIONAL_ROLE_COVER[role]) as PermissionKey[]) assert.ok(allOff.cover[k], `front desk covers ${k} while ${role} is off`);
  const fd = effective(['front-desk'], []);
  for (const k of ['workshop.technician.assign', 'workshop.job.work', 'store.grn.record', 'store.prs.release', 'workshop.refund.record', 'security.gate.operate'] as PermissionKey[]) {
    yes(fd, k, { branchId: A });
    no(fd, k, { branchId: B });
  }
  // The QuickBooks numbers and Ready to invoice are Accounts' and the Owner's only: never covered by Front Desk.
  no(fd, 'workshop.quickbooks_ref.manage', { branchId: A });
  // Everything on: no cover at all; the specialists do their own steps.
  const allOn = effectiveRoles(['front-desk'], [...OPTIONAL_ROLES]);
  assert.deepEqual(allOn.cover, {});
  const fdOn = effective(['front-desk'], [...OPTIONAL_ROLES]);
  for (const k of ['workshop.technician.assign', 'workshop.job.work', 'store.grn.record', 'workshop.refund.record', 'security.gate.operate'] as PermissionKey[]) no(fdOn, k, { branchId: A });
  // Only the Store Keeper off: store steps covered, the gate is not.
  const storeOff = effective(['front-desk'], ['workshop-supervisor', 'technician', 'accounts', 'security']);
  yes(storeOff, 'store.prs.release', { branchId: A });
  no(storeOff, 'security.gate.operate', { branchId: A });
  no(storeOff, 'workshop.technician.assign', { branchId: A });
  // Cover never reaches approvals that belong to the Owner.
  for (const k of ['workshop.estimate.final_approve', 'workshop.close.approve', 'store.cost.view', 'admin.roles.manage'] as PermissionKey[]) no(fd, k, { branchId: A });
  // Someone who is not Front Desk never gets the cover.
  assert.deepEqual(effectiveRoles(['accounts'], ['accounts']).cover, {});
});

test('Cover grants only catalogue permissions, and never more than the optional role itself', () => {
  for (const role of OPTIONAL_ROLES) {
    for (const [k, scope] of Object.entries(OPTIONAL_ROLE_COVER[role])) {
      assert.ok(k in PERMISSIONS, `${role} cover: unknown permission ${k}`);
      assert.notEqual(scope, 'ALL', `${role} cover: ${k} is branch-limited`);
      assert.notEqual(k, 'store.cost.view');
    }
  }
});

test('A grant added on the Roles page counts, but only for catalogue permissions', () => {
  const p = who(['technician'], { extraGrants: { 'workshop.payment.record': 'BRANCH' } });
  yes(p, 'workshop.payment.record', { branchId: A });
  no(p, 'workshop.payment.record', { branchId: B });
  assert.equal(decide(p, 'not.a.permission' as PermissionKey).allowed, false);
});

test('Several roles: the widest scope wins', () => {
  const p = who(['technician', 'front-desk']);
  assert.equal(scopeFor(p, 'workshop.job_card.view'), 'BRANCH');
  assert.equal(scopeFor(who(['front-desk', 'owner']), 'workshop.payment.record'), 'ALL');
});

test('Staff with no branch on their profile are not limited to one branch for viewing', () => {
  yes(who(['accounts'], { branchId: null }), 'workshop.payment.record', { branchId: B });
});

test('Approvals and money need the person to BELONG to the branch (homeBranch)', () => {
  no(who(['accounts'], { branchId: null }), 'workshop.payment.record', { branchId: A, homeBranch: true });
  yes(who(['accounts']), 'workshop.payment.record', { branchId: A, homeBranch: true });
  no(who(['accounts']), 'workshop.payment.record', { branchId: B, homeBranch: true });
  no(who(['workshop-supervisor'], { branchId: null }), 'workshop.estimate.approve', { branchId: B, homeBranch: true });
  // Organisation-wide (ALL) grants are unaffected; the platform support account decides nothing in the business.
  no(who([], { isSuperAdmin: true, branchId: null }), 'workshop.close.approve', { branchId: B, homeBranch: true });
  yes(who(['owner'], { branchId: null }), 'workshop.close.approve', { branchId: B, homeBranch: true });
});

test('Realistic duties: nobody approves their own estimate work by role alone', () => {
  // The person who prepares the estimate (front desk, technician) cannot give final approval.
  for (const slug of ['front-desk', 'technician', 'workshop-supervisor', 'accounts', 'store-keeper']) no(who([slug]), 'workshop.estimate.final_approve', { branchId: A, assigneeIds: ['me'] });
  // Approval permissions are held by the Owner, and the supervisor's first check only.
  for (const k of APPROVAL_PERMISSIONS) yes(who(['owner']), k, { branchId: A });
  no(who(['front-desk']), 'workshop.estimate.approve', { branchId: A });
});

test('The catalogue is internally consistent', () => {
  for (const [slug, grants] of Object.entries(ROLE_GRANTS)) {
    for (const k of Object.keys(grants)) assert.ok(k in PERMISSIONS, `${slug} grants unknown permission ${k}`);
  }
  for (const k of Object.values(PAGE_PERMISSIONS)) assert.ok(k in PERMISSIONS, `page permission ${k} exists`);
  for (const k of APPROVAL_PERMISSIONS) assert.ok(k in PERMISSIONS, `approval permission ${k} exists`);
  for (const [k, v] of Object.entries(PERMISSIONS)) assert.ok(v.label.length > 5 && !/[_]/.test(v.label), `${k} has a readable label`);
  // No permission for a module this edition does not have.
  for (const k of ALL_KEYS) assert.doesNotMatch(k, /^(plant|warranty|procurement|website|privacy)\.|exit_pass|reception|incident|assist|label\.print/, `${k} belongs to a removed module`);
});

test('Tenant fence: no scope, not even ALL, reaches another organisation', () => {
  const mine = ['branch-a', 'branch-a2'];
  const owner = who(['owner'], { organisationId: 'org-1', orgBranchIds: mine });
  yes(owner, 'audit.view', { branchId: 'branch-a2' });
  yes(owner, 'workshop.job_card.view', { branchId: 'branch-a2' });
  no(owner, 'workshop.job_card.view', { branchId: 'org-2-branch' });
  no(owner, 'store.cost.view', { branchId: 'org-2-branch' });
  const tech = who(['technician'], { organisationId: 'org-1', orgBranchIds: mine });
  no(tech, 'workshop.job.work', { branchId: 'org-2-branch', assigneeIds: ['me'] });
  assert.equal(decide(owner, 'workshop.job_card.view', { branchId: 'org-2-branch' }).reason, 'Outside your organisation');
  yes(who([], { isSuperAdmin: true, orgBranchIds: mine }), 'admin.settings.manage', { branchId: 'org-2-branch' });
  no(who([], { isSuperAdmin: true, orgBranchIds: mine }), 'workshop.job_card.view', { branchId: 'org-2-branch' });
});

test('the Chairman sees the whole business and costs, can change or approve nothing, and has no analytics (the Owner / GMD gives it)', () => {
  const g = ROLE_GRANTS.chairman!;
  for (const [k, scope] of Object.entries(g)) {
    assert.equal(scope, 'ALL', k);
    assert.match(k, /\.view$|^analytics\.|^audit\.view$|\.report$/, `${k} is read-only`);
  }
  assert.ok(g['store.cost.view'] && g['audit.view']);
  assert.ok(!g['analytics.business.view'] && !g['it.control_room.view'], 'analytics and the IT control room are the Owner / GMD\'s');
  const chair = who(['chairman']);
  for (const k of APPROVAL_PERMISSIONS) assert.equal(decide(chair, k).allowed, false, `the Chairman never decides ${k}`);
  for (const k of ['workshop.payment.record', 'admin.users.manage', 'admin.settings.manage', 'workshop.job_card.create', 'money.quickbooks.export'] as const) assert.equal(decide(chair, k).allowed, false, k);
});

test('the Administrator: the workshop, customers, vehicles, staff records and broadcasts; no analytics, IT control room or settings', () => {
  const adm = who(['administrator']);
  for (const k of ['admin.users.manage', 'admin.recycle_bin.manage', 'notifications.broadcast.send', 'workshop.view', 'workshop.job_card.view', 'crm.view', 'crm.manage', 'workshop.customer.manage'] as const) assert.equal(decide(adm, k).allowed, true, k);
  for (const k of ['admin.settings.manage', 'it.control_room.view', 'analytics.operations.view', 'admin.structure.manage', 'admin.roles.manage', 'store.cost.view', 'analytics.business.view', 'workshop.payment.record', 'workshop.refund.record', 'money.statement.view', 'money.quickbooks.export', 'workshop.job_card.create'] as const) assert.equal(decide(adm, k).allowed, false, k);
  for (const k of APPROVAL_PERMISSIONS) assert.equal(decide(adm, k).allowed, false, `the Administrator never decides ${k}`);
});
