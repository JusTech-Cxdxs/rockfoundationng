/**
 * The production set-up (scripts/setup-production.ts, lib/setup/production-core.ts):
 * what the environment must hold, when it refuses, and the one-time
 * set-password link. The database part (one organisation, one branch, one
 * Owner, nothing else) is run against a throwaway database by hand; see
 * docs/SETUP.md.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_OPTIONAL_ROLES } from '@ejo/utils/edition';
import {
  DEFAULT_BRANCH_NAME, PLATFORM_ROLE_NAME, PLATFORM_ROLE_SLUG, SETUP_ORG_NAME, SETUP_ORG_SLUG, demoSettingsFound, existingDataRefusal, lagosDateTime, organisationCreateData,
  readSetupEnv, setPasswordIdentifier, setPasswordUrl, setupFlags, setupPortalUrl,
} from '../lib/setup/production-core';
import { REAL_ORG_SLUG } from '../lib/demo/organisation';
import { PLATFORM_SUPPORT_LABEL } from '../lib/authz/catalogue';

const OK = {
  DIRECT_URL: 'postgresql://user:secret@localhost:5432/fresh',
  SETUP_OWNER_NAME: '  Chinedu   Okafor ',
  SETUP_OWNER_EMAIL: 'GMD@Example.com',
  NEXT_PUBLIC_PORTAL_URL: 'https://portal.example.com/',
};

test('a complete environment gives the plan: the Owner, the default branch (Ota Workshop) and the portal address', () => {
  const { plan, problems } = readSetupEnv(OK);
  assert.deepEqual(problems, []);
  assert.ok(plan);
  assert.equal(plan.ownerName, 'Chinedu Okafor');
  assert.equal(plan.ownerEmail, 'gmd@example.com');
  assert.equal(plan.branchName, DEFAULT_BRANCH_NAME);
  assert.equal(plan.branchName, 'Ota Workshop');
  assert.equal(plan.branchAddress, null);
  assert.equal(plan.branchCode, null);
  assert.equal(plan.portalUrl, 'https://portal.example.com');
  const named = readSetupEnv({ ...OK, SETUP_BRANCH_NAME: 'Sango Workshop', SETUP_BRANCH_CODE: 'sng', SETUP_BRANCH_ADDRESS: '2, Example Road, Sango Ota' }).plan!;
  assert.equal(named.branchName, 'Sango Workshop');
  assert.equal(named.branchCode, 'SNG');
  assert.equal(named.branchAddress, '2, Example Road, Sango Ota');
});

test('missing or wrong settings are all listed at once, never with their values', () => {
  const { plan, problems } = readSetupEnv({});
  assert.equal(plan, null);
  assert.equal(problems.length, 4);
  assert.ok(problems.some((p) => p.includes('DATABASE_URL')));
  assert.ok(problems.some((p) => p.includes('SETUP_OWNER_NAME')));
  assert.ok(problems.some((p) => p.includes('SETUP_OWNER_EMAIL')));
  assert.ok(problems.some((p) => p.includes('NEXT_PUBLIC_PORTAL_URL')));
  const wrong = readSetupEnv({ ...OK, SETUP_OWNER_EMAIL: 'not-an-email', NEXT_PUBLIC_PORTAL_URL: 'http://portal.example.com' }).problems;
  assert.equal(wrong.length, 2);
  assert.ok(wrong.some((p) => /valid email/.test(p)));
  assert.ok(wrong.some((p) => /https:\/\//.test(p)));
  assert.equal(readSetupEnv({ ...OK, NEXT_PUBLIC_PORTAL_URL: 'https://portal.example.com/login' }).problems.length, 1, 'an address with a path is refused');
  assert.deepEqual(readSetupEnv({ ...OK, NEXT_PUBLIC_PORTAL_URL: 'http://localhost:3001' }).problems, [], 'a local test address may use http');
  for (const p of readSetupEnv({ ...OK, DIRECT_URL: '', DATABASE_URL: '' }).problems) assert.ok(!p.includes('secret'));
});

test('a password is never taken: SETUP_OWNER_PASSWORD set is a refusal', () => {
  const { plan, problems } = readSetupEnv({ ...OK, SETUP_OWNER_PASSWORD: 'Sup3r-Secret-Value' });
  assert.equal(plan, null);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /SETUP_OWNER_PASSWORD/);
  assert.ok(!problems[0]!.includes('Sup3r-Secret-Value'), 'the value is never repeated');
});

test('any demo setting refuses the set-up (the real organisation never runs beside the demo); "off" values do not', () => {
  assert.deepEqual(demoSettingsFound(OK), []);
  assert.deepEqual(demoSettingsFound({ DEMO_LOAD: 'off', DEMO_DAILY_ACTIVITY: 'OFF', DEMO_STRICT: '0', DEMO_STAFF_PASSWORD: '' }), []);
  assert.deepEqual(demoSettingsFound({ DEMO_STAFF_PASSWORD: 'x', DEMO_ORG_SLUG: 'rock-foundation-demo', RESET_DEMO_PASSWORDS: 'yes', NEXT_PUBLIC_DEMO_MODE: '1', DEMO_LOAD: 'on' }), ['DEMO_LOAD', 'DEMO_ORG_SLUG', 'DEMO_STAFF_PASSWORD', 'NEXT_PUBLIC_DEMO_MODE', 'RESET_DEMO_PASSWORDS']);
  const r = readSetupEnv({ ...OK, DEMO_CUSTOMER_PASSWORD: 'demo-only-value' });
  assert.equal(r.plan, null);
  assert.match(r.problems[0]!, /Demo settings are set \(DEMO_CUSTOMER_PASSWORD\)/);
  assert.ok(!r.problems[0]!.includes('demo-only-value'));
  assert.equal(readSetupEnv({ ...OK, SETUP_OWNER_EMAIL: 'gmd@demo.rockfoundation.example.com' }).plan, null, 'a demo address is not the Owner');
});

test('the portal address: SETUP_PORTAL_URL, then NEXT_PUBLIC_PORTAL_URL, then BETTER_AUTH_URL (without /api/auth)', () => {
  assert.equal(setupPortalUrl({ BETTER_AUTH_URL: 'https://portal.example.com/api/auth' }), 'https://portal.example.com');
  assert.equal(setupPortalUrl({ BETTER_AUTH_URL: 'https://a.example.com', NEXT_PUBLIC_PORTAL_URL: 'https://b.example.com/' }), 'https://b.example.com');
  assert.equal(setupPortalUrl({ SETUP_PORTAL_URL: 'https://c.example.com', NEXT_PUBLIC_PORTAL_URL: 'https://b.example.com' }), 'https://c.example.com');
  assert.equal(setupPortalUrl({}), '');
});

test('the command line: four options and an env file; anything else is refused', () => {
  assert.deepEqual(setupFlags([]), { allowExisting: false, newOwnerLink: false, newPlatformLink: false, envFile: null, unknown: [] });
  assert.deepEqual(setupFlags(['--allow-existing', '--env-file', '.env.setup']), { allowExisting: true, newOwnerLink: false, newPlatformLink: false, envFile: '.env.setup', unknown: [] });
  assert.equal(setupFlags(['--new-platform-link']).newPlatformLink, true);
  assert.equal(setupFlags(['--env-file=/tmp/x.env']).envFile, '/tmp/x.env');
  assert.equal(setupFlags(['--new-owner-link']).newOwnerLink, true);
  assert.deepEqual(setupFlags(['--force', '--env-file']).unknown, ['--force', '--env-file']);
  // A link for an existing Owner needs only the address and the email.
  assert.deepEqual(readSetupEnv({ ...OK, SETUP_OWNER_NAME: '' }, { newOwnerLink: true }).problems, []);
});

test('the platform support account: optional, both settings or neither, its own address, never a password', () => {
  assert.equal(readSetupEnv(OK).plan!.platform, null, 'not asked for: none is made');
  const withPlatform = readSetupEnv({ ...OK, SETUP_PLATFORM_EMAIL: ' Support@Example.com ', SETUP_PLATFORM_NAME: '  Platform   Person ' });
  assert.deepEqual(withPlatform.problems, []);
  assert.deepEqual(withPlatform.plan!.platform, { name: 'Platform Person', email: 'support@example.com' });
  const onlyEmail = readSetupEnv({ ...OK, SETUP_PLATFORM_EMAIL: 'support@example.com' });
  assert.equal(onlyEmail.plan, null);
  assert.match(onlyEmail.problems.join(' '), /SETUP_PLATFORM_NAME is not/);
  assert.match(readSetupEnv({ ...OK, SETUP_PLATFORM_NAME: 'Platform Person' }).problems.join(' '), /SETUP_PLATFORM_EMAIL is not/);
  assert.match(readSetupEnv({ ...OK, SETUP_PLATFORM_EMAIL: 'not-an-email', SETUP_PLATFORM_NAME: 'Platform Person' }).problems.join(' '), /SETUP_PLATFORM_EMAIL is not a valid/);
  assert.match(readSetupEnv({ ...OK, SETUP_PLATFORM_EMAIL: 'gmd@example.com', SETUP_PLATFORM_NAME: 'Platform Person' }).problems.join(' '), /the Owner's address/);
  assert.match(readSetupEnv({ ...OK, SETUP_PLATFORM_EMAIL: 'x@demo.rockfoundation.example.com', SETUP_PLATFORM_NAME: 'Platform Person' }).problems.join(' '), /demo address/);
  const pw = readSetupEnv({ ...OK, SETUP_PLATFORM_EMAIL: 'support@example.com', SETUP_PLATFORM_NAME: 'Platform Person', SETUP_PLATFORM_PASSWORD: 'Never-Taken-1' });
  assert.equal(pw.plan, null);
  assert.match(pw.problems.join(' '), /SETUP_PLATFORM_PASSWORD/);
  assert.ok(!pw.problems.join(' ').includes('Never-Taken-1'));
  // A fresh link for it needs only its address (no Owner details).
  assert.deepEqual(readSetupEnv({ DIRECT_URL: OK.DIRECT_URL, NEXT_PUBLIC_PORTAL_URL: OK.NEXT_PUBLIC_PORTAL_URL, SETUP_PLATFORM_EMAIL: 'support@example.com' }, { newPlatformLink: true }).problems, []);
  assert.match(readSetupEnv(OK, { newPlatformLink: true }).problems.join(' '), /--new-platform-link needs/);
  assert.match(readSetupEnv(OK, { newOwnerLink: true, newPlatformLink: true }).problems.join(' '), /one at a time/);
  // The platform team's role (the slug every "platform team" check finds), named as the workshop sees it.
  assert.equal(PLATFORM_ROLE_SLUG, 'master-administrator');
  assert.equal(PLATFORM_ROLE_NAME, PLATFORM_SUPPORT_LABEL);
  assert.equal(PLATFORM_SUPPORT_LABEL, 'Platform support');
});

test('the set-up script makes the platform account itself and never brings back the MASTER_ADMIN_* seed', () => {
  const file = [join(__dirname, '..', 'scripts', 'setup-production.ts'), join(__dirname, '..', '..', 'scripts', 'setup-production.ts')].find((f) => existsSync(f))!;
  const script = readFileSync(file, 'utf8');
  assert.ok(!/process\.env\.MASTER_ADMIN/.test(script), 'no MASTER_ADMIN_* setting is read');
  assert.ok(!/packages\/database\/prisma\/seed|from '.*seed'/.test(script), 'the build seed is not run');
  assert.ok(script.includes("accountType: 'ADMIN'") && script.includes('isSuperAdmin: true'), 'the platform team\'s role and account type');
  assert.ok(script.includes("printLink(r.platform.link, 'platform')"), 'its own one-time link is printed');
});

test('an empty database goes ahead; one with an organisation is refused unless --allow-existing, which only completes Rock Foundation Automobile', () => {
  const none = { allowExisting: false, newOwnerLink: false };
  assert.equal(existingDataRefusal({ organisations: [] }, none), null);
  const real = { slug: SETUP_ORG_SLUG, name: SETUP_ORG_NAME, isDemo: false };
  assert.match(existingDataRefusal({ organisations: [real] }, none)!, /already has an organisation \("Rock Foundation Automobile"\).*--allow-existing/);
  assert.equal(existingDataRefusal({ organisations: [real] }, { ...none, allowExisting: true }), null);
  const other = { slug: 'lagos-fleet', name: 'Lagos Fleet Services', isDemo: false };
  assert.match(existingDataRefusal({ organisations: [other] }, { ...none, allowExisting: true })!, /never adds a second organisation/);
  const demo = { slug: 'rock-foundation-demo', name: 'Rock Foundation Automobile (Demo)', isDemo: true };
  assert.match(existingDataRefusal({ organisations: [real, demo] }, { ...none, allowExisting: true })!, /demo organisation/);
  assert.match(existingDataRefusal({ organisations: [{ ...real, isDemo: true }] }, { ...none, allowExisting: true })!, /marked as a demo/);
  // --new-owner-link needs the organisation, and nothing else.
  assert.match(existingDataRefusal({ organisations: [] }, { ...none, newOwnerLink: true })!, /no Rock Foundation Automobile organisation/);
  assert.equal(existingDataRefusal({ organisations: [real] }, { ...none, newOwnerLink: true }), null);
  assert.match(existingDataRefusal({ organisations: [] }, { ...none, newPlatformLink: true })!, /no platform support account/);
  assert.equal(existingDataRefusal({ organisations: [real] }, { ...none, newPlatformLink: true }), null);
});

test('the organisation: the real slug, never a demo, Accounts the only optional role on', () => {
  assert.equal(SETUP_ORG_SLUG, REAL_ORG_SLUG);
  assert.deepEqual([...DEFAULT_OPTIONAL_ROLES], ['accounts']);
  const data = organisationCreateData(DEFAULT_OPTIONAL_ROLES);
  assert.equal(data.name, 'Rock Foundation Automobile');
  assert.equal(data.slug, 'rock-foundation');
  assert.deepEqual(data.optionalRoles, ['accounts']);
  assert.equal(data.isDemo, false);
  assert.ok(!JSON.stringify(Object.values(data)).toLowerCase().includes('demo'), 'no demo name, address or number');
});

test('the set-password link is Better Auth\'s reset route on the portal, opening the portal\'s /reset-password page', () => {
  assert.equal(setPasswordUrl('https://portal.example.com/', 'abc_DEF-123'), 'https://portal.example.com/api/auth/reset-password/abc_DEF-123?callbackURL=%2Freset-password');
  assert.equal(setPasswordIdentifier('abc'), 'reset-password:abc');
  // The same shape the welcome email uses (lib/staff-onboarding.ts).
  // From tests/ (tsx) or from .test-out/tests/ (npm test).
  const file = [join(__dirname, '..', 'lib', 'staff-onboarding.ts'), join(__dirname, '..', '..', 'lib', 'staff-onboarding.ts')].find((f) => existsSync(f))!;
  const onboarding = readFileSync(file, 'utf8');
  assert.ok(onboarding.includes('identifier: `reset-password:${token}`'));
  assert.ok(onboarding.includes("/reset-password/${token}?callbackURL=${encodeURIComponent('/reset-password')}"));
});

test('dates are DD/MM/YYYY, Lagos time', () => {
  assert.equal(lagosDateTime(new Date('2026-12-07T08:30:00Z')), '07/12/2026 09:30');
});

test('the workshop sees the platform team as "Platform support" in the Job Card and vehicle histories and on the audit trail', () => {
  const read = (...parts: string[]) => readFileSync([join(__dirname, '..', ...parts), join(__dirname, '..', '..', ...parts)].find((f) => existsSync(f))!, 'utf8');
  const workshop = read('lib', 'actions', 'workshop.ts');
  assert.equal((workshop.match(/const userById = await historyNames\(userIds\);/g) ?? []).length, 2, 'both histories use the masked names');
  assert.ok(/async function historyNames[\s\S]{0,700}!viewerIsPlatform && u\.roles\.some\([\s\S]{0,80}isSuperAdmin\) \? PLATFORM_SUPPORT_LABEL : u\.fullName/.test(workshop));
  const audit = read('lib', 'actions', 'audit-logs.ts');
  assert.ok(audit.includes('hiddenPlatform.has(id) ? []'), 'an entry about the platform account names no record');
  assert.ok(audit.includes('!viewerPlatform && u.roles.some((r) => r.role.isSuperAdmin) ? PLATFORM_SUPPORT_LABEL : u.fullName'), 'nor does a changed value');
});
