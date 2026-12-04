/**
 * Staff records: employee IDs (format, running number, what may be typed),
 * the optional company email, and who may switch a person off or delete
 * them (the platform administrator only, to the Recycle bin). Pure: no
 * database. The server half is checked by reading its source.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanEmployeeId, formatEmployeeId, nextEmployeeIdAfter, organisationEmployeeIdPrefix, sequenceOf, uniqueBranchPrefixes } from '../lib/employee-id';
import { activeChangeRefusal, cleanCompanyEmail, deleteRefusal, lastHolderRefusal, showsDeleteButton, type StaffActor, type StaffTarget } from '../lib/staff-rules';
import { binHref, isKeptAccount, KEPT_ACCOUNT, parseSnapshot } from '../lib/recycle-bin/rules';

// apps/portal, whether run from the compiled .test-out/tests or straight from tests/.
const ROOT = existsSync(join(__dirname, '..', 'package.json')) ? join(__dirname, '..') : join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

// ── Employee IDs ──────────────────────────────────────────────────────

test('employee IDs: a person with no branch gets the organisation\'s own running number (RFA-0001)', () => {
  const prefix = organisationEmployeeIdPrefix('Rock Foundation Automobile');
  assert.equal(prefix, 'RFA');
  assert.equal(nextEmployeeIdAfter(prefix, []), 'RFA-0001');
  assert.equal(nextEmployeeIdAfter(prefix, [null, undefined]), 'RFA-0001');
  assert.equal(nextEmployeeIdAfter(prefix, ['RFA-0001', 'RFA-0002']), 'RFA-0003');
  // Branch IDs (three parts) and other organisations never count towards it.
  assert.equal(nextEmployeeIdAfter(prefix, ['RFA-OTA-0040', 'XYZ-0099', 'RFA-0004']), 'RFA-0005');
  assert.equal(sequenceOf('RFA', 'RFA-OTA-0040'), null);
});

test('employee IDs: the running number is latest + 1, never reused, and grows past four digits', () => {
  // Gaps are left as they are (a deleted or changed ID is never handed out again below the top).
  assert.equal(nextEmployeeIdAfter('RFA-OTA', ['RFA-OTA-0001', 'RFA-OTA-0007']), 'RFA-OTA-0008');
  assert.equal(nextEmployeeIdAfter('RFA-OTA', ['RFA-OTA-9999']), 'RFA-OTA-10000');
  // The highest number counts, in whatever order they come.
  assert.equal(nextEmployeeIdAfter('RFA-OTA', ['RFA-OTA-0012', 'RFA-OTA-0003']), 'RFA-OTA-0013');
  // Hand-typed IDs in another shape are ignored.
  assert.equal(nextEmployeeIdAfter('RFA-OTA', ['RFA-OTA-12A', 'EMP-7']), 'RFA-OTA-0001');
  assert.equal(formatEmployeeId('RFA', 1), 'RFA-0001');
  // A branch's ID and the organisation's never look alike.
  const branch = uniqueBranchPrefixes('Rock Foundation Automobile', [{ id: 'b1', name: 'Ota Workshop' }]).get('b1')!;
  assert.equal(branch, 'RFA-OTA');
  assert.notEqual(nextEmployeeIdAfter(branch, []), nextEmployeeIdAfter('RFA', []));
});

test('employee IDs: what the Owner or an Administrator may type', () => {
  assert.deepEqual(cleanEmployeeId('  rfa-0012 '), { ok: true, value: 'RFA-0012' });
  assert.deepEqual(cleanEmployeeId('HR/2026/07'), { ok: true, value: 'HR/2026/07' });
  assert.deepEqual(cleanEmployeeId('E7'), { ok: true, value: 'E7' });
  for (const bad of ['', '   ', 'A', 'RFA 0012', 'RFA-0012!', '-RFA', 'RFA-', 'x'.repeat(41), null, 42]) {
    assert.equal(cleanEmployeeId(bad).ok, false, String(bad));
  }
  // Every staff member keeps one: emptying it is refused, not saved.
  const empty = cleanEmployeeId('');
  assert.ok(!empty.ok && /keeps one/.test(empty.message));
});

// ── Company email ─────────────────────────────────────────────────────

test('company email: optional, trimmed, small letters, and it must be an email address', () => {
  assert.deepEqual(cleanCompanyEmail(''), { ok: true, value: null });
  assert.deepEqual(cleanCompanyEmail('   '), { ok: true, value: null });
  assert.deepEqual(cleanCompanyEmail(undefined), { ok: true, value: null });
  assert.deepEqual(cleanCompanyEmail('  Ada.Obi@Example.COM '), { ok: true, value: 'ada.obi@example.com' });
  for (const bad of ['ada', 'ada@', '@example.com', 'ada@example', 'ada obi@example.com', `${'a'.repeat(250)}@example.com`]) {
    assert.equal(cleanCompanyEmail(bad).ok, false, bad);
  }
});

// ── Who may switch off and delete ─────────────────────────────────────

const actor = (roleSlugs: string[], extra: Partial<StaffActor> = {}): StaffActor => ({ userId: 'me', isSuperAdmin: false, roleSlugs, branchOnly: false, ...extra });
const person = (roleSlugs: string[], extra: Partial<StaffTarget> = {}): StaffTarget => ({ id: 'them', roleSlugs, isPlatform: false, isPlatformOwner: false, isActive: true, deleted: false, ...extra });
const owner = actor(['owner']);
const administrator = actor(['administrator']);
const platform = actor([], { isSuperAdmin: true });

test('switching off and on: the Owner and the Administrator both may', () => {
  for (const who of [owner, administrator, platform]) {
    assert.equal(activeChangeRefusal(who, person(['technician']), false), null);
    assert.equal(activeChangeRefusal(who, person(['front-desk'], { isActive: false }), true), null);
    assert.equal(activeChangeRefusal(who, person(['administrator']), false), null);
  }
});

test('switching off: never yourself, never the platform owner, an Owner only by an Owner', () => {
  assert.match(activeChangeRefusal(owner, person(['technician'], { id: 'me' }), false)!, /your own account/);
  assert.match(activeChangeRefusal(administrator, person(['administrator'], { id: 'me' }), false)!, /your own account/);
  assert.match(activeChangeRefusal(owner, person(['technician'], { isPlatformOwner: true }), false)!, /platform owner/);
  assert.match(activeChangeRefusal(administrator, person(['owner']), false)!, /Only the Owner/);
  assert.equal(activeChangeRefusal(owner, person(['owner']), false), null, 'another Owner may (the last ACTIVE Owner is counted under a lock)');
  // A branch-only manager never switches an Owner or Administrator.
  assert.match(activeChangeRefusal(actor(['branch-admin'], { branchOnly: true }), person(['administrator']), false)!, /Only the Owner/);
  // The platform team is invisible to organisations; someone in the Recycle bin is restored first.
  assert.match(activeChangeRefusal(owner, person([], { isPlatform: true }), false)!, /no longer exists/);
  assert.match(activeChangeRefusal(owner, person(['technician'], { deleted: true, isActive: false }), true)!, /Recycle bin/);
});

test('the last active Owner (and the last Platform Administrator) can never be switched off', () => {
  assert.match(lastHolderRefusal({ slug: 'owner', isSuperAdmin: false }, 0)!, /last active Owner/);
  assert.equal(lastHolderRefusal({ slug: 'owner', isSuperAdmin: false }, 1), null);
  assert.match(lastHolderRefusal({ slug: 'platform-admin', isSuperAdmin: true }, 0)!, /last active Platform Administrator/);
  assert.equal(lastHolderRefusal({ slug: 'technician', isSuperAdmin: false }, 0), null);
});

test('delete: the platform administrator only — the Owner and the Administrator never see the button', () => {
  assert.equal(showsDeleteButton(owner), false);
  assert.equal(showsDeleteButton(administrator), false);
  assert.equal(showsDeleteButton(platform), true);
  const off = person(['technician'], { isActive: false });
  assert.match(deleteRefusal(owner, off)!, /Only the platform administrator/);
  assert.match(deleteRefusal(administrator, off)!, /Only the platform administrator/);
  assert.equal(deleteRefusal(platform, off), null);
  // Switched off first (so the last active Owner never goes this way); never yourself, the platform team or the platform owner.
  assert.match(deleteRefusal(platform, person(['technician']))!, /Switch the account off first/);
  assert.match(deleteRefusal(platform, person([], { id: 'me', isActive: false }))!, /your own account/);
  assert.match(deleteRefusal(platform, person([], { isPlatform: true, isActive: false }))!, /Platform Administrator cannot be deleted/);
  assert.match(deleteRefusal(platform, person(['owner'], { isPlatformOwner: true, isActive: false }))!, /platform owner/);
  assert.match(deleteRefusal(platform, person(['technician'], { isActive: false, deleted: true }))!, /already in the Recycle bin/);
});

// ── The Recycle bin keeps the account ─────────────────────────────────

test('a deleted staff member is kept: the bin item is a marker, not a copy, and restores to their page', () => {
  assert.equal(isKeptAccount(KEPT_ACCOUNT), true);
  assert.equal(isKeptAccount(JSON.parse(JSON.stringify(KEPT_ACCOUNT))), true, 'as stored in the database');
  assert.equal(isKeptAccount({ v: 1, entity: 'User', rows: [] }), false);
  assert.equal(isKeptAccount(null), false);
  // The marker is never mistaken for a copy of rows to re-insert.
  assert.equal(parseSnapshot(KEPT_ACCOUNT), null);
  assert.equal(binHref('User', 'u1'), '/users/u1');
});

test('server: delete sends to the Recycle bin and never removes the row; restore clears the mark', () => {
  const admin = read('lib/actions/users-admin.ts');
  const del = admin.slice(admin.indexOf('export async function deleteStaffToRecycleBin('));
  assert.match(del, /authorize\('admin\.users\.manage'/);
  assert.match(del, /deleteRefusal\(staffActor\(p, null\), staffTarget\(user\)\)/);
  assert.match(del, /moveStaffToBinKept\(/);
  assert.match(del, /writeAuditLog\(\{[\s\S]{0,80}action: 'user\.moved_to_recycle_bin'/);
  assert.doesNotMatch(admin, /\.user\.delete\(|\.user\.deleteMany\(|deleteAccountAndPersonal/, 'no hard delete of a person');
  const bin = read('lib/recycle-bin/server.ts');
  const move = bin.slice(bin.indexOf('export async function moveStaffToBinKept('), bin.indexOf('const group ='));
  assert.match(move, /lockExisting\(tx, 'user'/);
  assert.match(move, /if \(u\.isActive\) throw/);
  assert.match(move, /data: \{ deletedAt: now, isActive: false \}/);
  assert.match(move, /tx\.session\.deleteMany\(\{ where: \{ userId: id \} \}\)/, 'signed out everywhere');
  assert.doesNotMatch(move, /deleteRoot|user\.delete\(/);
  const restore = bin.slice(bin.indexOf('export async function restoreFromBin('), bin.indexOf('// ── Purge'));
  assert.match(restore, /isKeptAccount\(item\.snapshot\)[\s\S]{0,400}data: \{ deletedAt: null, isActive: false \}/, 'restored, switched off');
});

test('server: switching off is audited, signs out everywhere and goes through the rules', () => {
  const admin = read('lib/actions/users-admin.ts');
  const fn = admin.slice(admin.indexOf('export async function setStaffActive('), admin.indexOf('export async function signOutEverywhere('));
  assert.match(fn, /authorize\('admin\.users\.manage'/);
  assert.match(fn, /activeChangeRefusal\(staffActor\(p, branchOnly\), staffTarget\(user\), active\)/);
  assert.match(fn, /lockRows\(tx, 'role'/);
  assert.match(fn, /lastHolderRefusal\(role, othersActive\)/);
  assert.match(fn, /action: active \? 'user\.reactivated' : 'user\.deactivated'/);
  const update = admin.slice(admin.indexOf('export async function updateStaffRecord('));
  assert.match(update, /cleanEmployeeId\(input\.employeeId\)/);
  assert.match(update, /cleanCompanyEmail\(input\.companyEmail\)/);
  assert.match(update, /action: 'user\.record_updated'/);
  // The Staff list shows Delete to the platform team only.
  assert.match(read('app/(app)/users/page.tsx'), /\{isPlatformTeam && !u\.isActive && !u\.roles\.some\(\(r\) => r\.isPlatform\) \? \(\s*<form action=\{deleteStaffFormAction\}/);
});
