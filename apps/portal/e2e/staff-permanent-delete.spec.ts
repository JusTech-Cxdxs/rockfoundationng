import { test, expect, type Browser, type Page } from '@playwright/test';
import { E2E_PASSWORD, MASTER, who } from './people';
import { as, expectHealthy, open, signIn, waitOutcome } from './helpers';
import { db, freshVehicle, jobCardIdFromUrl } from './db';
import { openJobCard } from './workflows';

/**
 * Deleting a staff member permanently (the Owner / GMD only): the
 * Administrator deletes a leaver to the Recycle bin from Staff; the GMD then
 * uses "Delete permanently" in the bin with the reason and their email typed
 * in. Their personal details and sign-in records are gone; past job cards
 * still show their name and employee ID. The Administrator never sees the
 * button and is refused a form sent anyway; the platform account cannot
 * open Staff or the bin at all; the Platform support account can never be
 * deleted.
 */
test.describe.configure({ mode: 'serial' });

const stamp = Date.now().toString(36).toUpperCase().slice(-6);
const LEAVER = { name: 'Bayo Leaver', email: `bayo.leaver.${stamp.toLowerCase()}@e2e.test`, employeeId: `E2E-DEL-${stamp}` };
const PROTECTED = { name: 'Second Platform Desk', email: `platform.desk.${stamp.toLowerCase()}@e2e.test` };
const S = { userId: '', jobUrl: '', itemId: '', protectedId: '' };

const binRow = (page: Page, text: string) => page.getByTestId('bin-row').filter({ hasText: text });

async function asMaster(page: Page) {
  await page.goto('about:blank');
  await page.context().clearCookies();
  await signIn(page, MASTER.email, MASTER.password);
}

/** The Administrator's sign-in cookies, from a separate browser context. */
async function adminCookies(browser: Browser) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await signIn(p, who('administrator').email, E2E_PASSWORD);
  const cookies = await ctx.cookies();
  await ctx.close();
  return cookies;
}

test.beforeAll(async () => {
  // Fixture: a technician who has left and was already switched off by the Owner, with
  // personal details, an employee record and a password.
  const prisma = db();
  const tech = await prisma.user.findUniqueOrThrow({ where: { email: who('technician').email }, select: { organisationId: true, branchId: true, departmentId: true, roles: { select: { roleId: true } } } });
  const u = await prisma.user.create({
    data: {
      fullName: LEAVER.name, email: LEAVER.email, employeeId: LEAVER.employeeId, companyEmail: `bayo.${stamp.toLowerCase()}@company.example.com`, phone: '0800 000 0000', photoUrl: 'https://example.com/bayo.jpg',
      organisationId: tech.organisationId, branchId: tech.branchId, departmentId: tech.departmentId, isActive: false, emailVerified: true,
      roles: { create: tech.roles.map((r) => ({ roleId: r.roleId })) },
      employeeProfile: { create: { jobTitle: 'Technician', emergencyContactName: 'Ngozi Leaver', emergencyContactRelationship: 'Sister', emergencyContactPhone: '0800 000 0001' } },
      accounts: { create: { accountId: `bayo-${stamp}`, providerId: 'credential', password: 'not-a-real-hash' } },
    },
    select: { id: true },
  });
  S.userId = u.id;
  // Fixture: a second platform support account, already switched off and in the bin.
  const platformRole = await prisma.role.findFirstOrThrow({ where: { isSuperAdmin: true, users: { some: { user: { email: MASTER.email } } } }, select: { id: true } });
  const master = await prisma.user.findUniqueOrThrow({ where: { email: MASTER.email }, select: { id: true } });
  const p = await prisma.user.create({
    data: { fullName: PROTECTED.name, email: PROTECTED.email, accountType: 'ADMIN', organisationId: tech.organisationId, isActive: false, deletedAt: new Date(), roles: { create: [{ roleId: platformRole.id }] } },
    select: { id: true },
  });
  S.protectedId = p.id;
  await prisma.recycleBinItem.create({
    data: { organisationId: tech.organisationId!, entityType: 'User', entityId: p.id, reference: 'Platform desk', label: PROTECTED.name, reason: 'Fixture: protected account', snapshot: { v: 1, entity: 'User', kept: true }, deletedById: master.id, purgeAfter: new Date(Date.now() + 7 * 86_400_000) },
  });
});

test.afterAll(async () => {
  // Leave the platform fixture out of every other spec's way (it never could be deleted).
  if (S.protectedId) {
    await db().recycleBinItem.deleteMany({ where: { entityId: S.protectedId } }).catch(() => {});
    await db().user.delete({ where: { id: S.protectedId } }).catch(() => {});
  }
});

test('a past job card shows the technician’s name and employee ID', async ({ page }) => {
  const { plate } = await freshVehicle('DEL');
  await as(page, 'front-desk');
  S.jobUrl = await openJobCard(page, { plate, complaint: 'Brake noise (leaver’s job)' });
  // Fixture: this job was done by the leaver before they left.
  await db().jobCard.update({ where: { id: await jobCardIdFromUrl(S.jobUrl) }, data: { assignedTechnicianId: S.userId } });
  await open(page, S.jobUrl);
  await expect(page.getByTestId('technician-employee-id')).toHaveText(LEAVER.employeeId);
  await expect(page.getByText(LEAVER.name).first()).toBeVisible();
});

test('the Administrator deletes the leaver to the Recycle bin from Staff', async ({ page }) => {
  await as(page, 'administrator');
  await open(page, `/users/${S.userId}`);
  await page.getByLabel(`Why ${LEAVER.name} is being deleted`).fill('Left the company in November');
  await page.getByLabel(`Type ${LEAVER.email} to confirm deleting ${LEAVER.name}`).fill(LEAVER.email);
  await page.getByRole('button', { name: 'Delete to the Recycle bin' }).click();
  await waitOutcome(page, /\/users\?status=deleted/);
  const item = await db().recycleBinItem.findFirstOrThrow({ where: { entityType: 'User', entityId: S.userId, restoredAt: null, purgedAt: null } });
  S.itemId = item.id;
});

test('the Administrator sees the leaver in the bin but no "Delete permanently", and a form sent anyway is refused', async ({ page, browser }) => {
  await as(page, 'administrator');
  await open(page, `/recycle-bin?q=${encodeURIComponent(LEAVER.employeeId)}`);
  const row = binRow(page, LEAVER.employeeId);
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: 'Restore' })).toBeVisible();
  await expect(row.getByText('Delete permanently')).toHaveCount(0);
  await expect(row).toContainText('Only the Owner / GMD can delete a staff member permanently.');

  // The GMD's form, sent with the Administrator signed in.
  await as(page, 'owner');
  await open(page, `/recycle-bin?q=${encodeURIComponent(LEAVER.employeeId)}`);
  const mine = binRow(page, LEAVER.employeeId);
  await mine.locator('summary', { hasText: 'Delete permanently' }).click();
  await mine.getByLabel('Reason for deleting permanently').fill('Trying as the Administrator');
  await mine.getByLabel(/To confirm, type their employee ID/).fill(LEAVER.employeeId);
  await page.context().clearCookies();
  await page.context().addCookies(await adminCookies(browser));
  await mine.getByRole('button', { name: 'Delete permanently' }).click();
  await page.waitForURL((u) => u.searchParams.has('error'));
  await expect(page.getByRole('alert').filter({ hasText: 'Access denied. Only the Owner / GMD can delete a staff member permanently.' })).toBeVisible();
  const still = await db().user.findUniqueOrThrow({ where: { id: S.userId }, select: { email: true, phone: true } });
  expect(still.email, 'nothing was erased').toBe(LEAVER.email);
  expect(still.phone).toBe('0800 000 0000');
});

test('the platform account cannot open Staff or the Recycle bin', async ({ page }) => {
  await asMaster(page);
  for (const url of ['/users', `/users/${S.userId}`, '/recycle-bin']) {
    await page.goto(url);
    await expect(page, url).toHaveURL(/access-denied/);
  }
});

test('the Platform support account can never be deleted', async ({ page }) => {
  await as(page, 'owner');
  await open(page, `/recycle-bin?q=${encodeURIComponent(PROTECTED.name)}`);
  const row = binRow(page, PROTECTED.name);
  await row.locator('summary', { hasText: 'Delete permanently' }).click();
  await row.getByLabel('Reason for deleting permanently').fill('Checking the protection');
  // Refused before the confirmation is read (it has no employee ID: its full name is asked).
  await row.getByLabel(/To confirm, type their (employee ID|full name)/).fill(PROTECTED.name);
  await row.getByRole('button', { name: 'Delete permanently' }).click();
  await page.waitForURL((u) => u.searchParams.has('error'));
  await expect(page.getByRole('alert').filter({ hasText: 'The Platform support account can never be deleted.' })).toBeVisible();
  const p = await db().user.findUniqueOrThrow({ where: { id: S.protectedId }, select: { email: true } });
  expect(p.email).toBe(PROTECTED.email);
});

test('the GMD deletes permanently: a wrong employee ID is refused, then the right one erases the personal details', async ({ page }) => {
  await as(page, 'owner');
  await open(page, `/recycle-bin?q=${encodeURIComponent(LEAVER.employeeId)}`);
  let row = binRow(page, LEAVER.employeeId);
  await row.locator('summary', { hasText: 'Delete permanently' }).click();
  await expect(row.getByText('This cannot be undone.')).toBeVisible();
  await row.getByLabel('Reason for deleting permanently').fill('Left the company; asked for details to be removed');
  // The employee ID is asked (on screen for everyone), never the email.
  await row.getByLabel(/To confirm, type their employee ID/).fill('E2E-NOT-THEM');
  await row.getByRole('button', { name: 'Delete permanently' }).click();
  await page.waitForURL((u) => u.searchParams.has('error'));
  await expect(page.getByRole('alert').filter({ hasText: `Type the employee ID exactly (${LEAVER.employeeId}) to confirm.` })).toBeVisible();

  // The confirmation is open again for the right employee ID.
  row = binRow(page, LEAVER.employeeId);
  await expect(row.getByText('This cannot be undone.')).toBeVisible();
  await row.getByLabel('Reason for deleting permanently').fill('Left the company; asked for details to be removed');
  await row.getByLabel(/To confirm, type their employee ID/).fill(LEAVER.employeeId.toLowerCase());
  await row.getByRole('button', { name: 'Delete permanently' }).click();
  await waitOutcome(page, /\/recycle-bin\?state=purged&deleted=/);
  await expect(page.getByRole('status').filter({ hasText: 'deleted permanently' })).toContainText(`${LEAVER.name} (${LEAVER.employeeId}) deleted permanently.`);
  await expectHealthy(page);

  // Erased: sign-in email, company email, phone, photo, employee contact details and every sign-in record.
  const u = await db().user.findUniqueOrThrow({ where: { id: S.userId }, select: { fullName: true, employeeId: true, email: true, companyEmail: true, phone: true, photoUrl: true, image: true, isActive: true, employeeProfile: { select: { emergencyContactName: true, emergencyContactPhone: true, emergencyContactRelationship: true, jobTitle: true } } } });
  expect(u.email).toBe(`deleted-${S.userId}@deleted.invalid`);
  expect([u.companyEmail, u.phone, u.photoUrl, u.image]).toEqual([null, null, null, null]);
  expect(u.isActive).toBe(false);
  expect(u.employeeProfile).toMatchObject({ emergencyContactName: null, emergencyContactPhone: null, emergencyContactRelationship: null });
  expect(await db().account.count({ where: { userId: S.userId } })).toBe(0);
  expect(await db().session.count({ where: { userId: S.userId } })).toBe(0);
  // Kept: the name and employee ID.
  expect(u.fullName).toBe(LEAVER.name);
  expect(u.employeeId).toBe(LEAVER.employeeId);
  // Who, when and why.
  const item = await db().recycleBinItem.findUniqueOrThrow({ where: { id: S.itemId } });
  const gmd = await db().user.findUniqueOrThrow({ where: { email: who('owner').email }, select: { id: true } });
  expect(item.purgedById).toBe(gmd.id);
  expect(item.purgedAt).not.toBeNull();
  expect(item.label).not.toContain(LEAVER.email);
  const audit = await db().auditLog.findFirstOrThrow({ where: { action: 'user.deleted_permanently', entityId: S.userId } });
  expect(audit.userId).toBe(gmd.id);
  expect(audit.metadata).toMatchObject({ person: LEAVER.name, employeeId: LEAVER.employeeId, reason: 'Left the company; asked for details to be removed' });
  expect(JSON.stringify(audit.metadata)).not.toContain(LEAVER.email);

  // Once only: the button is gone.
  await open(page, `/recycle-bin?state=all&q=${encodeURIComponent(LEAVER.employeeId)}`);
  await expect(binRow(page, LEAVER.employeeId).getByText('Delete permanently', { exact: true })).toHaveCount(0);
});

test('afterwards: the leaver cannot sign in, and the past job card still shows their name and employee ID', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(LEAVER.email);
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login/);

  await as(page, 'owner');
  await open(page, S.jobUrl);
  await expect(page.getByTestId('technician-employee-id')).toHaveText(LEAVER.employeeId);
  await expect(page.getByText(LEAVER.name).first()).toBeVisible();
  // The bin shows who deleted them: the GMD.
  await open(page, `/recycle-bin?state=all&q=${encodeURIComponent(LEAVER.employeeId)}`);
  await expect(binRow(page, LEAVER.employeeId)).toContainText(`Deleted permanently by ${who('owner').name}`);
  await expect(binRow(page, LEAVER.employeeId)).not.toContainText(LEAVER.email);
});
