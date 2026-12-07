import { test, expect, type Page } from '@playwright/test';
import { as, uniq } from './helpers';
import { who } from './people';
import { db, freshVehicle } from './db';
import { openJobCard } from './workflows';
import { FINANCE_ON } from './edition';

/**
 * Wherever a person is picked, a few letters of the name filter the staff
 * list, on a desktop (a click opens the search) and on a phone (a tap opens a
 * sheet). The name is always picked from the staff list, never typed
 * freehand, never scrolled for. Here: the job's technician, from the one line
 * "Supervisor: … · Technician: …" and its Change link.
 */
test.describe.configure({ mode: 'serial' });
test.skip(FINANCE_ON, 'the desk writes the people on the job in the short flow (operations-only edition)');

const TECH = { name: `Bayo Bench ${uniq()}` };
const OTHER = { name: `Kelechi Panelbeater ${uniq()}` };

test.beforeAll(async () => {
  const owner = await db().user.findUniqueOrThrow({ where: { email: who('owner').email }, select: { organisationId: true, branchId: true } });
  for (const p of [TECH, OTHER]) {
    await db().user.create({ data: { fullName: p.name, email: `nologin-${uniq().replace(/[^a-z0-9]/gi, '')}@staff.invalid`, organisationId: owner.organisationId, branchId: owner.branchId, accountType: 'EMPLOYEE', isActive: true } });
  }
});

async function pickTechnician(page: Page, open: (select: import('@playwright/test').Locator) => Promise<void>) {
  const people = page.getByTestId('job-people');
  await expect(people.getByTestId('people-line')).toContainText('Technician: not set');
  await people.getByTestId('people-change').click();
  const select = people.locator('select[name="technicianId"]');
  await expect(select).toHaveAttribute('data-search', 'person');
  await open(select);
  const sheet = page.getByTestId('select-search');
  await expect(sheet).toBeVisible();
  const box = sheet.getByPlaceholder('Type a few letters of the name…');
  await expect(box).toBeFocused();
  await box.fill('bay');
  const options = sheet.getByRole('option');
  await expect(options.filter({ hasText: TECH.name })).toHaveCount(1);
  await expect(options.filter({ hasText: OTHER.name })).toHaveCount(0);
  for (const text of await options.allInnerTexts()) expect(text.toLowerCase()).toContain('bay');
  await options.filter({ hasText: TECH.name }).click();
  await expect(sheet).toHaveCount(0);
  await people.getByRole('button', { name: 'Save' }).click();
  await page.waitForURL(/status=people_saved/);
  await expect(page.getByTestId('people-line')).toContainText(`Technician: ${TECH.name}`);
  await expect(page.getByTestId('people-change').getByText('Change', { exact: true })).toBeVisible();
}

test('desktop: the technician is found by typing a few letters of the name', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await as(page, 'front-desk');
  await openJobCard(page, { plate: (await freshVehicle('PKD')).plate, complaint: 'Pick by name (desktop)' });
  await pickTechnician(page, (select) => select.click());
});

test('phone: a tap opens the name search, the same way', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await as(page, 'front-desk');
  await openJobCard(page, { plate: (await freshVehicle('PKM')).plate, complaint: 'Pick by name (phone)' });
  await pickTechnician(page, (select) => select.tap());
  await context.close();
});
