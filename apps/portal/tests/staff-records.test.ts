/**
 * Staff records: employee IDs (format, running number, what may be typed),
 * the optional company email, and who may switch a person off or delete
 * them (the Owner / GMD and the Administrator, to the Recycle bin; only the
 * Owner / GMD permanently). Pure: no
 * database. The server half is checked by reading its source.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanEmployeeId, formatEmployeeId, nextEmployeeIdAfter, organisationEmployeeIdPrefix, sequenceOf, uniqueBranchPrefixes } from '../lib/employee-id';
import { activeChangeRefusal, cleanCompanyEmail, confirmEmailMatches, deleteRefusal, ERASED_PROFILE_FIELDS, ERASED_USER_FIELDS, erasedEmail, isErasedEmail, lastHolderRefusal, PERMANENT_DELETE_DENIED, permanentDeleteRefusal, showsDeleteButton, type StaffActor, type StaffTarget } from '../lib/staff-rules';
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

test('delete (to the Recycle bin): the Owner / GMD and the Administrator; never the platform support account', () => {
  assert.equal(showsDeleteButton(owner), true);
  assert.equal(showsDeleteButton(administrator), true);
  assert.equal(showsDeleteButton(platform), false);
  const off = person(['technician'], { isActive: false });
  assert.equal(deleteRefusal(owner, off), null);
  assert.equal(deleteRefusal(administrator, off), null);
  assert.match(deleteRefusal(platform, off)!, /Only the Owner \/ GMD or the Administrator/);
  assert.match(deleteRefusal(actor(['front-desk']), off)!, /Only the Owner \/ GMD or the Administrator/);
  // An Owner or Administrator is deleted by the Owner / GMD only.
  assert.match(deleteRefusal(administrator, person(['administrator'], { isActive: false }))!, /Only the Owner \/ GMD can delete/);
  assert.equal(deleteRefusal(owner, person(['administrator'], { isActive: false })), null);
  // Switched off first (so the last active Owner never goes this way); never yourself, the platform team or the platform owner.
  assert.match(deleteRefusal(owner, person(['technician']))!, /Switch the account off first/);
  assert.match(deleteRefusal(owner, person([], { id: 'me', isActive: false }))!, /your own account/);
  assert.match(deleteRefusal(owner, person([], { isPlatform: true, isActive: false }))!, /Platform Administrator cannot be deleted/);
  assert.match(deleteRefusal(owner, person(['owner'], { isPlatformOwner: true, isActive: false }))!, /platform owner/);
  assert.match(deleteRefusal(owner, person(['technician'], { isActive: false, deleted: true }))!, /already in the Recycle bin/);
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
  // The Staff list shows Delete to the Owner / GMD and the Administrator (showsDeleteButton).
  assert.match(read('app/(app)/users/page.tsx'), /\{canDelete && !u\.isActive && !u\.roles\.some\(\(r\) => r\.isPlatform\) \? \(\s*<form action=\{deleteStaffFormAction\}/);
  assert.match(read('lib/actions/users-admin.ts'), /canDelete: showsDeleteButton\(p\)/);
});

// ── Delete permanently (from the Recycle bin) ─────────────────────────

const inBin = (extra: Partial<StaffTarget> = {}) => ({ ...person(['technician'], { isActive: false, deleted: true, ...extra }), erased: false });

test('delete permanently: only the Owner / GMD — the Administrator and the platform support account get Access denied', () => {
  assert.equal(permanentDeleteRefusal(owner, inBin(), 'IN_BIN'), null);
  assert.equal(permanentDeleteRefusal(owner, inBin(), 'EXPIRED'), null, 'also after the restore period ran out');
  assert.equal(permanentDeleteRefusal(platform, inBin(), 'IN_BIN'), PERMANENT_DELETE_DENIED);
  assert.equal(permanentDeleteRefusal(administrator, inBin(), 'IN_BIN'), PERMANENT_DELETE_DENIED);
  assert.equal(permanentDeleteRefusal(actor(['branch-admin'], { branchOnly: true }), inBin(), 'IN_BIN'), PERMANENT_DELETE_DENIED);
  assert.match(PERMANENT_DELETE_DENIED, /^Access denied\./);
  // The refusal comes before anything about the person, so nothing is revealed.
  assert.equal(permanentDeleteRefusal(administrator, inBin({ isPlatform: true }), 'PURGED'), PERMANENT_DELETE_DENIED);
});

test('delete permanently: the Platform support account and the platform owner can never be deleted', () => {
  assert.match(permanentDeleteRefusal(owner, inBin({ isPlatform: true }), 'IN_BIN')!, /Platform support account can never be deleted/);
  assert.match(permanentDeleteRefusal(owner, inBin({ isPlatformOwner: true }), 'IN_BIN')!, /platform owner's account can never be deleted/);
  assert.match(permanentDeleteRefusal(owner, inBin({ id: 'me' }), 'IN_BIN')!, /your own account/);
});

test('delete permanently: only someone in the Recycle bin, and only once', () => {
  assert.match(permanentDeleteRefusal(owner, inBin({ deleted: false }), 'IN_BIN')!, /in the Recycle bin/);
  assert.match(permanentDeleteRefusal(owner, inBin({ isActive: true }), 'IN_BIN')!, /in the Recycle bin/);
  assert.match(permanentDeleteRefusal(owner, inBin(), 'RESTORED')!, /restored/);
  assert.match(permanentDeleteRefusal(owner, inBin(), 'PURGED')!, /already been deleted permanently/);
  assert.match(permanentDeleteRefusal(owner, { ...inBin(), erased: true }, 'IN_BIN')!, /already been deleted permanently/);
});

test('delete permanently: the typed email must match (any case, spaces trimmed)', () => {
  assert.equal(confirmEmailMatches('ada@example.com', 'ada@example.com'), true);
  assert.equal(confirmEmailMatches('  Ada@Example.com ', 'ada@example.com'), true);
  assert.equal(confirmEmailMatches('ada@example.co', 'ada@example.com'), false);
  assert.equal(confirmEmailMatches('', 'ada@example.com'), false);
  assert.equal(confirmEmailMatches(undefined, 'ada@example.com'), false);
});

test('delete permanently: the sign-in email becomes a placeholder that can never receive mail', () => {
  const e = erasedEmail('u_123');
  assert.equal(e, 'deleted-u_123@deleted.invalid');
  assert.equal(isErasedEmail(e), true);
  assert.equal(isErasedEmail('ada@example.com'), false);
  assert.equal(isErasedEmail(null), false);
  // Every personal field on the account and the employee record is cleared.
  for (const k of ['companyEmail', 'phone', 'photoUrl', 'image', 'whatsappOptInById'] as const) assert.equal(ERASED_USER_FIELDS[k], null, k);
  assert.equal(ERASED_USER_FIELDS.isActive, false);
  for (const k of ['emergencyContactName', 'emergencyContactRelationship', 'emergencyContactPhone', 'signatureUrl'] as const) assert.equal(ERASED_PROFILE_FIELDS[k], null, k);
  // The name and employee ID are never in the erase list: past job cards keep them.
  assert.equal('fullName' in ERASED_USER_FIELDS, false);
  assert.equal('employeeId' in ERASED_USER_FIELDS, false);
  // Mail to a placeholder address is never attempted.
  assert.match(read('lib/email.ts'), /isPlaceholderEmail\(x\)/);
});

test('server: delete permanently refuses everyone but the Owner / GMD before looking anything up', () => {
  const admin = read('lib/actions/users-admin.ts');
  const fn = admin.slice(admin.indexOf('export async function deleteStaffPermanently('));
  const denied = fn.indexOf('if (!isGmd(p)) return refuse(');
  assert.ok(denied > 0, 'refused (and logged as a denial)');
  assert.ok(denied < fn.indexOf('recycleBinItem.findUnique'), 'before the bin entry is read');
  assert.match(fn, /permanentDeleteRefusal\(p, \{ \.\.\.staffTarget\(user\), erased: isErasedEmail\(user\.email\) \}, binState\(item\)\)/);
  // Confirmed with the employee ID (on screen for everyone), never the email.
  assert.match(fn, /const confirm = permanentDeleteConfirmValue\(user\)/);
  assert.match(fn, /confirmEmailMatches\(confirmEmail, confirm\.value\)/);
  // Erased: the account's details, every sign-in record, the employee contact details and documents.
  assert.match(fn, /ERASED_USER_FIELDS, email: erasedEmail\(user\.id\)/);
  assert.match(fn, /tx\.session\.deleteMany\(\{ where: \{ userId: user\.id \} \}\)/);
  assert.match(fn, /tx\.account\.deleteMany\(\{ where: \{ userId: user\.id \} \}\)/);
  assert.match(fn, /tx\.verification\.deleteMany/);
  assert.match(fn, /tx\.employeeDocument\.deleteMany/);
  assert.match(fn, /tx\.employeeProfile\.updateMany\(\{ where: \{ userId: user\.id \}, data: ERASED_PROFILE_FIELDS \}\)/);
  // The row stays (job cards, parts lines and history point at it); never a hard delete.
  assert.doesNotMatch(fn, /\.user\.delete\(|\.user\.deleteMany\(/);
  // Who, when and why; the bin entry keeps the name and employee ID, never the email.
  assert.match(fn, /purgedAt: now, purgedById: p\.userId, label: binLabel\(\[user\.fullName, user\.employeeId\]\)/);
  assert.match(fn, /action: 'user\.deleted_permanently'[\s\S]{0,200}reason: reason\.reason/);
  assert.doesNotMatch(fn.slice(fn.indexOf("action: 'user.deleted_permanently'")), /email: user\.email/);
  // No money, stock or QuickBooks field is touched.
  assert.doesNotMatch(fn, /quickbooks|qb[A-Z]|invoice|stock/i);
});

test('server: the clean-up and "Remove for good" skip staff kept in the bin; the page offers Delete permanently to the Owner / GMD only', () => {
  const bin = read('lib/recycle-bin/server.ts');
  const purge = bin.slice(bin.indexOf('export async function purgeItems('), bin.indexOf('export async function purgeExpiredOnSchedule('));
  assert.match(purge, /const kept = await keptAccountItemIds\(found\)/);
  assert.match(purge, /found\.filter\(\(it\) => !kept\.has\(it\.id\)\)/);
  const list = read('lib/actions/recycle-bin.ts');
  assert.match(list, /const gmd = isGmd\(p\);\s*const keptEmails = gmd && kept\.size/, 'the email is sent to the Owner / GMD only');
  const page = read('app/(app)/recycle-bin/page.tsx');
  assert.match(page, /const permanent = gmd && r\.keptAccount && live/);
  assert.match(page, /This cannot be undone\./);
  assert.match(page, /isPlatform && !r\.keptAccount \? \(\s*<form action=\{purgeSelectedFormAction\}/);
});

test('staff without a login: a placeholder address that can never receive mail, shown as "No login"', async () => {
  const { noLoginEmail, isPlaceholderEmail, hasLogin, NO_LOGIN_LABEL } = await import('../lib/staff-rules');
  const e = noLoginEmail('A1B2c3!');
  assert.equal(e, 'nologin-a1b2c3@staff.invalid');
  assert.equal(isPlaceholderEmail(e), true);
  assert.equal(isPlaceholderEmail(erasedEmail('u1')), true);
  assert.equal(isPlaceholderEmail('ada@example.com'), false);
  assert.equal(hasLogin(e), false);
  assert.equal(hasLogin(''), false);
  assert.equal(hasLogin('ada@example.com'), true);
  assert.equal(NO_LOGIN_LABEL, 'No login');
});

test('delete confirmation: the email when they have a login, else the employee ID, else the full name', async () => {
  const { deleteConfirmValue, noLoginEmail } = await import('../lib/staff-rules');
  assert.deepEqual(deleteConfirmValue({ email: 'ada@example.com', employeeId: 'RFA-1', fullName: 'Ada Obi' }), { value: 'ada@example.com', what: 'email' });
  assert.equal(deleteConfirmValue({ email: noLoginEmail('x'), employeeId: 'RFA-1', fullName: 'Ada Obi' }).value, 'RFA-1');
  assert.equal(deleteConfirmValue({ email: noLoginEmail('x'), employeeId: null, fullName: 'Ada Obi' }).value, 'Ada Obi');
  const { permanentDeleteConfirmValue, withoutPlaceholderEmails } = await import('../lib/staff-rules');
  assert.deepEqual(permanentDeleteConfirmValue({ employeeId: 'RFA-1', fullName: 'Ada Obi' }), { value: 'RFA-1', what: 'employee ID' });
  assert.deepEqual(permanentDeleteConfirmValue({ employeeId: null, fullName: 'Ada Obi' }), { value: 'Ada Obi', what: 'full name' });
  assert.equal(withoutPlaceholderEmails(`QA Admin Emeka Bin · ${noLoginEmail('4530eae1cbf5eced69')} · RFA-0003`), 'QA Admin Emeka Bin · RFA-0003');
  assert.equal(withoutPlaceholderEmails('Ada Obi · ada@example.com · RFA-1'), 'Ada Obi · ada@example.com · RFA-1');
});

test('server: adding staff without a login creates no password and sends no email; a login can be given later', () => {
  const src = read('lib/actions/users-admin.ts');
  const create = src.slice(src.indexOf('export async function createStaffMember('), src.indexOf('export async function giveStaffLogin('));
  assert.match(create, /noLoginEmail\(/);
  assert.match(create, /if \(giveLogin\)/);
  const give = src.slice(src.indexOf('export async function giveStaffLogin('));
  assert.match(give, /authorize\('admin\.users\.manage'/);
  assert.match(give, /already has a login/i);
  assert.match(give, /updateMany\(\{ where: \{ id: user\.id, email: user\.email \}/);
  assert.match(give, /'user\.login_given'/);
  const resend = src.slice(src.indexOf('export async function resendWelcomeEmail('));
  assert.match(resend.slice(0, 1500), /hasLogin\(/);
});
