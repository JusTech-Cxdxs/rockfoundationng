import { test, expect, type Page } from '@playwright/test';
import { CUSTOMER, E2E_PASSWORD, OTHER_ORG_ADMIN, SEED_PARTS, who } from './people';
import { as, expectHealthy, signIn } from './helpers';
import { db, freshVehicle } from './db';
import { jobNumber, openJobCard, setJobPeople } from './workflows';
import { FINANCE_ON, STORE_ON } from './edition';

/**
 * The header search finds a Job Card by number, a customer by name, a
 * vehicle by plate and a part — and another organisation's administrator
 * searching the very same words finds none of them.
 */
test.describe.configure({ mode: 'serial' });

const S = { plate: '', number: '', url: '' };

/** Type into the header search (desktop) and return its results popup once the answer is in. */
async function search(page: Page, q: string) {
  const box = page.getByRole('combobox', { name: 'Search everything' });
  await box.fill(q);
  // The field's wrapper holds the field and, once results arrive, the popup.
  const panel = box.locator('xpath=ancestor::div[2]');
  const answered = panel.getByRole('listbox', { name: 'Search results' }).or(panel.getByText(/^Nothing found for/)).or(panel.getByText(/Search isn’t available/));
  await expect(answered.first()).toBeVisible();
  await expect(panel.getByRole('status', { name: 'Searching' })).toHaveCount(0);
  await expect(panel, 'the search must answer, not fail').not.toContainText('Search isn’t available');
  return panel;
}

test.beforeAll(async () => { S.plate = (await freshVehicle('SRC', { make: 'Mazda', model: 'CX-5' })).plate; });

test('front desk finds the Job Card, the customer, the vehicle; Store finds the part', async ({ page }) => {
  await as(page, 'front-desk');
  S.url = await openJobCard(page, { plate: S.plate, complaint: 'Search me' });
  S.number = await jobNumber(page);

  let panel = await search(page, S.number);
  await expect(panel.getByRole('option', { name: new RegExp(S.number) })).toBeVisible();
  await panel.getByRole('option', { name: new RegExp(S.number) }).first().click();
  await page.waitForURL(new RegExp(S.url));

  panel = await search(page, CUSTOMER.name);
  await expect(panel.getByRole('option', { name: new RegExp(CUSTOMER.name) }).first()).toBeVisible();

  panel = await search(page, S.plate);
  await expect(panel.getByRole('option', { name: /Mazda CX-5/ }).first()).toBeVisible();
  await panel.getByRole('option', { name: /Mazda CX-5/ }).first().click();
  await page.waitForURL(/\/workshop\/vehicles\/[^/]+\/edit/);
  await expectHealthy(page);

  // The Store's parts only where the edition has it (edition.ts): with the store off, search never offers one.
  if (STORE_ON) {
    await as(page, 'store-keeper');
    panel = await search(page, SEED_PARTS.brakePads.name);
    await expect(panel.getByRole('option', { name: new RegExp(SEED_PARTS.brakePads.number) }).first()).toBeVisible();
  } else {
    panel = await search(page, SEED_PARTS.brakePads.number);
    await expect(panel.getByRole('option', { name: new RegExp(SEED_PARTS.brakePads.number) })).toHaveCount(0);
  }
});

/**
 * Search finds what each person may open, and opens it: the technician their own
 * jobs and those jobs' vehicles (each opens on the job); Accounts the Job Cards and
 * their customers (each opens on the customer's job). Nobody is offered a record
 * whose page would refuse them.
 */
test('the technician finds their own job and its vehicle; Accounts finds Job Cards and customers', async ({ page }) => {
  test.skip(FINANCE_ON, 'the desk puts the technician on the job in the short flow (operations-only edition)');
  test.setTimeout(180_000);
  const tech = who('technician');
  // The desk puts the technician on S's job; a second job stays with nobody.
  await as(page, 'front-desk');
  await page.goto(S.url);
  await setJobPeople(page, { technician: tech });
  const other = (await freshVehicle('SRO', { make: 'Kia', model: 'Rio' })).plate;
  const otherUrl = await openJobCard(page, { plate: other, complaint: 'Not the technician’s job' });
  const otherNumber = await jobNumber(page);

  await as(page, 'technician');
  let panel = await search(page, S.number);
  await expect(panel.getByRole('option', { name: new RegExp(S.number) }).first()).toBeVisible();
  panel = await search(page, S.plate);
  const vehicle = panel.getByRole('option', { name: /Mazda CX-5/ }).first();
  await expect(vehicle).toContainText(`On ${S.number}`);
  await vehicle.click();
  await page.waitForURL(new RegExp(S.url));
  await expectHealthy(page);
  // Not theirs: neither the job nor its vehicle.
  panel = await search(page, otherNumber);
  await expect(panel.getByRole('option', { name: new RegExp(otherNumber) })).toHaveCount(0);
  panel = await search(page, other);
  await expect(panel.getByRole('option', { name: /Kia Rio/ })).toHaveCount(0);
  // The customer of their job opens that job, with no phone shown (as on the Job Card); a phone number finds no one.
  const { phone } = await db().customer.findUniqueOrThrow({ where: { email: CUSTOMER.email }, select: { phone: true } });
  panel = await search(page, CUSTOMER.name);
  const theirs = panel.getByRole('option', { name: new RegExp(`^${CUSTOMER.name}`) }).first();
  await expect(theirs).toContainText(/On JC-/);
  if (phone) {
    await expect(theirs).not.toContainText(phone);
    panel = await search(page, phone);
    await expect(panel.getByRole('option', { name: new RegExp(`^${CUSTOMER.name}`) })).toHaveCount(0);
    await expect(panel.getByRole('option', { name: new RegExp(S.number) })).toHaveCount(0);
  }

  await as(page, 'accounts');
  panel = await search(page, otherNumber);
  await panel.getByRole('option', { name: new RegExp(otherNumber) }).first().click();
  await page.waitForURL(new RegExp(otherUrl));
  await expectHealthy(page);
  panel = await search(page, CUSTOMER.name);
  // The customer's own entry (its label is the name), not a Job Card that mentions them.
  const customer = panel.getByRole('option', { name: new RegExp(`^${CUSTOMER.name}`) }).first();
  await expect(customer).toContainText(/On JC-/);
  await customer.click();
  await page.waitForURL(/\/workshop\/job-cards\/[^/?#]+/);
  await expectHealthy(page);
});

test('special characters and emoji in the search never break it', async ({ page }) => {
  await as(page, 'front-desk');
  for (const q of [`Ünïcødé 🚗 '"<script>alert(1)</script>`, '%_\\', 'a'.repeat(300)]) {
    const panel = await search(page, q);
    await expect(panel).toContainText(/Nothing found for|Pages|Job Cards/);
  }
  await expectHealthy(page);
});

test('another organisation’s administrator finds none of it', async ({ page }) => {
  await signIn(page, OTHER_ORG_ADMIN.email, E2E_PASSWORD);
  for (const q of [S.number, CUSTOMER.name, S.plate, SEED_PARTS.brakePads.number, SEED_PARTS.brakePads.name]) {
    const panel = await search(page, q);
    await expect(panel, `"${q}" must not be found by another organisation`).toContainText('Nothing found for');
  }
});
