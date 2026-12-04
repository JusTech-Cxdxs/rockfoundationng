import { test, expect } from '@playwright/test';
import { E2E_PASSWORD, who } from './people';
import { signIn, signOut, latestMail, linkIn } from './helpers';
import { db } from './db';
import type { Locator, Page } from '@playwright/test';

/** One workshop: no branch to choose. A department (the first), and a login only when asked for. */
async function fillAddStaff(page: Page, form: Locator, o: { name: string; email?: string; role?: string }) {
  await form.getByLabel('Full name').fill(o.name);
  if (o.email) {
    await form.getByRole('checkbox', { name: 'Give this person a login' }).check();
    await form.getByLabel('Work email').fill(o.email);
  }
  await form.getByRole('textbox', { name: 'Department' }).click();
  await page.getByRole('option').first().click();
  if (o.role) {
    await form.getByRole('textbox', { name: 'First role' }).fill(o.role);
    await page.getByRole('option', { name: o.role }).first().click();
  }
}
/** RFA-0001 (one workshop), or ORG-BRANCH-0001 when several branches are on. */
const EMPLOYEE_ID = /^[A-Z0-9]+(?:-[A-Z0-9]+)?-\d{4}$/;

/**
 * The whole onboarding journey, for real: an administrator adds a person →
 * the welcome email arrives (employee ID, role, access, rules, link) → the
 * new person sets a password from the link → signs in → sees their profile.
 */
test('add a staff member, welcome email, set password, first sign-in', async ({ page, request }) => {
  const email = `new.starter.${Date.now()}@e2e.test`;
  await signIn(page, who('owner').email, E2E_PASSWORD);
  await page.goto('/users/new');
  const form = page.locator('#add-staff');
  await fillAddStaff(page, form, { name: 'Nkechi Newstarter', email, role: 'Technician' });
  await form.getByRole('button', { name: 'Add and send the welcome email' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Staff member added' })).toBeVisible();
  const idText = (await page.getByRole('status').filter({ hasText: 'employee ID' }).textContent()) ?? '';
  const employeeId = /employee ID ([A-Z0-9]+(?:-[A-Z0-9]+)?-\d{4})/.exec(idText)?.[1];
  expect(employeeId, 'an employee ID was issued').toMatch(EMPLOYEE_ID);
  await expect(page.getByRole('listitem', { name: 'Nkechi Newstarter' })).toContainText(employeeId!);

  const mail = await latestMail(request, email, /Welcome to EJO/);
  expect(mail.html).toContain(employeeId!);
  expect(mail.html).toContain('Technician');
  expect(mail.html).toContain('The rules');
  expect(mail.html).toContain('on work assigned to you');
  const link = linkIn(mail.html, /reset-password/);

  await signOut(page);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Set your password' })).toBeVisible();
  const pw = 'Starter-Pass-2026!';
  await page.getByLabel('New password').fill(pw);
  await page.getByLabel('Type it again').fill(pw);
  await page.getByRole('button', { name: 'Set password' }).click();
  await page.waitForURL(/\/login\?reset=done/);
  await signIn(page, email, pw);
  await page.goto('/profile');
  await expect(page.getByText(employeeId!)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What I can do' })).toBeVisible();
});

test('a duplicate email is refused and what was typed stays', async ({ page }) => {
  await signIn(page, who('owner').email, E2E_PASSWORD);
  await page.goto('/users/new');
  const form = page.locator('#add-staff');
  await fillAddStaff(page, form, { name: 'Duplicate Person', email: who('technician').email });
  await form.getByRole('button', { name: 'Add and send the welcome email' }).click();
  await expect(form.getByRole('alert')).toContainText('already has that email');
  await expect(form.getByLabel('Full name')).toHaveValue('Duplicate Person');
});

test('a technician cannot add staff, even by calling the page directly', async ({ page }) => {
  await signIn(page, who('technician').email, E2E_PASSWORD);
  await page.goto('/users');
  await expect(page).toHaveURL(/access-denied/);
});

test('a staff member without a login: on the staff list with an employee ID, never emailed', async ({ page }) => {
  await signIn(page, who('administrator').email, E2E_PASSWORD);
  await page.goto('/users/new');
  const form = page.locator('#add-staff');
  const name = `Emeka Nologin ${Date.now().toString(36)}`;
  await fillAddStaff(page, form, { name, role: 'Technician' });
  await expect(form.getByLabel('Work email')).toHaveCount(0);
  await form.getByRole('button', { name: 'Add to the staff list' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Staff member added' })).toBeVisible();
  await expect(page.getByText('They are on the staff list without a login')).toBeVisible();
  const idText = (await page.getByRole('status').filter({ hasText: 'employee ID' }).textContent()) ?? '';
  expect(/employee ID ([A-Z0-9]+(?:-[A-Z0-9]+)?-\d{4})/.exec(idText)?.[1]).toMatch(EMPLOYEE_ID);
  await expect(page.getByRole('listitem', { name })).toBeVisible();
  // No login: no sign-in record and no real address, so nothing is ever emailed to them.
  const u = await db().user.findFirstOrThrow({ where: { fullName: name }, select: { email: true, _count: { select: { accounts: true } } } });
  expect(u.email).toMatch(/\.invalid$/);
  expect(u._count.accounts).toBe(0);
});
