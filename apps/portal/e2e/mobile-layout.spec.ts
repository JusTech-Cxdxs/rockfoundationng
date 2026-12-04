import { test, expect, type Locator, type Page } from '@playwright/test';
import { CUSTOMER, SUPERMANAGER } from './people';
import { as, open, expectHealthy, noSidewaysScroll } from './helpers';
import { db, freshVehicle } from './db';
import { addLine, assignTechnician, card, jcForm, notifyCustomer, openJobCard, recordPayment, submitEstimate, supervisorApproves, technicianAccepts, revealSideForm } from './workflows';
import { FINANCE_ON, FINANCE_OFF, STORE_ON } from './edition';

/**
 * Phone layout regressions the owner reported, on a small Android phone
 * (360 × 780): the header shows the whole wordmark, estimate lines never
 * overlap, an estimate line can be added on a phone, and the busy pages do
 * not scroll sideways.
 */
test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
test.describe.configure({ mode: 'serial' });

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
const inside = (inner: Box, outer: Box) =>
  inner.x >= outer.x - 1 && inner.y >= outer.y - 1 && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1;

/** Nothing inside cut off with an ellipsis or spilling out of its own box. */
async function notClipped(locator: Locator, what: string) {
  const { scroll, client } = await locator.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(scroll, `${what} is cut off (${scroll} > ${client})`).toBeLessThanOrEqual(client + 1);
}

/** Each estimate line: the visible cells never overlap and stay inside their line. */
async function estimateLinesReadable(page: Page) {
  const rows = card(page, 'Estimate').locator('table tbody tr');
  const count = await rows.count();
  expect(count, 'estimate lines on the page').toBeGreaterThan(0);
  for (let r = 0; r < count; r++) {
    const row = rows.nth(r);
    const rowBox = (await row.boundingBox())!;
    const cells: { name: string; box: Box }[] = [];
    for (const cell of await row.locator(':scope > td').all()) {
      if (!(await cell.isVisible())) continue;
      const box = await cell.boundingBox();
      if (!box || box.width === 0 || box.height === 0) continue;
      const name = (await cell.getAttribute('data-cell')) ?? 'cell';
      expect(inside(box, rowBox), `line ${r + 1}: ${name} spills out of its line`).toBe(true);
      await notClipped(cell, `line ${r + 1}: ${name}`);
      cells.push({ name, box });
    }
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        expect(overlaps(cells[i]!.box, cells[j]!.box), `line ${r + 1}: ${cells[i]!.name} overlaps ${cells[j]!.name}`).toBe(false);
      }
    }
  }
}

const S = { url: '', plate: '' };

test('header: the full logo fits beside search, bell and account', async ({ page }) => {
  await as(page, 'front-desk');
  await page.goto('/dashboard');
  await page.locator('main h1').first().waitFor();
  const header = page.locator('header').first();
  const headerBox = (await header.boundingBox())!;
  const brand = header.getByRole('link', { name: /: dashboard$/ });
  await expect(brand).toBeVisible();
  // The workshop's own logo, exactly as published (public/brand/logo.png).
  const logo = brand.locator('img[src="/brand/logo.png"]');
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), 'the logo file loads').toBe(true);
  const box = (await logo.boundingBox())!;
  expect(inside(box, headerBox), 'the logo sits inside the header').toBe(true);
  expect(box.x + box.width, 'logo inside the screen').toBeLessThanOrEqual(360);
  // The logo never runs under the buttons on the right.
  const brandBox = (await brand.boundingBox())!;
  const account = (await header.getByRole('button', { name: 'Account menu' }).boundingBox())!;
  expect(brandBox.x + brandBox.width, 'logo clear of the account button').toBeLessThanOrEqual(account.x);
  await noSidewaysScroll(page, '/dashboard');
});

test('estimate on a phone: lines are added on the phone and each line reads without overlap', async ({ page }) => {
  test.skip(!FINANCE_ON, FINANCE_OFF);
  S.plate = (await freshVehicle('MOB')).plate;
  await as(page, 'front-desk');
  S.url = await openJobCard(page, { plate: S.plate, supervisor: SUPERMANAGER, complaint: 'AC not cooling and an oil leak under the engine' });
  await supervisorApproves(page, S.url, SUPERMANAGER);
  await assignTechnician(page);
  await technicianAccepts(page, S.url);

  await as(page, 'technician');
  await open(page, S.url);
  await addLine(page, { type: 'EXTERNAL_PART', description: 'Differential overhaul at the outside machine shop, including new bearings and seals', price: 1215000, qty: 2 });
  await as(page, SUPERMANAGER);
  await open(page, S.url);
  await addLine(page, { type: 'LABOUR', description: 'Labour', price: 80000 });
  await addLine(page, { type: 'SUNDRY', description: 'Sundry', price: 7000 });

  await estimateLinesReadable(page);
  // 2 × 1,215,000 + 80,000 + 7,000
  await expect(page.getByText('Total Estimate').locator('..')).toContainText('₦2,517,000.00');
  await test.step('Edit and Remove are thumb-sized', async () => {
    const line = card(page, 'Estimate').locator('table tbody tr').filter({ has: page.getByRole('link', { name: 'Edit', exact: true }) }).first();
    for (const name of ['Edit', 'Remove']) {
      const box = (await line.getByRole(name === 'Edit' ? 'link' : 'button', { name, exact: true }).boundingBox())!;
      expect(box.height, `${name} button height`).toBeGreaterThanOrEqual(38);
    }
  });
  await noSidewaysScroll(page, S.url);
});

/** Every visible control of a form: inside the screen, clear of the others, and thumb-sized. */
async function formFitsPhone(form: Locator, what: string) {
  const controls: { name: string; box: Box }[] = [];
  for (const el of await form.locator('input:not([type="hidden"]), select, textarea, button').all()) {
    if (!(await el.isVisible())) continue;
    const box = (await el.boundingBox())!;
    const name = (await el.getAttribute('name')) ?? (await el.getAttribute('aria-label')) ?? ((await el.textContent()) ?? '').trim().slice(0, 30);
    expect(box.x, `${what}: ${name} starts off the screen`).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, `${what}: ${name} is wider than the screen`).toBeLessThanOrEqual(361);
    expect(box.height, `${what}: ${name} is too small to tap`).toBeGreaterThanOrEqual(38);
    controls.push({ name, box });
  }
  expect(controls.length, `${what}: controls on the form`).toBeGreaterThan(1);
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      expect(overlaps(controls[i]!.box, controls[j]!.box), `${what}: ${controls[i]!.name} overlaps ${controls[j]!.name}`).toBe(false);
    }
  }
}

test('opening a Job Card on a phone: the form fits and nothing overlaps', async ({ page }) => {
  await as(page, 'front-desk');
  await open(page, '/workshop/job-cards');
  // On a phone the form waits behind its button, at the top of the list.
  await expect(page.getByRole('button', { name: 'Open a new Job Card' })).toBeVisible();
  await revealSideForm(page, 'open-job-card');
  const form = jcForm(page, 'Open Job Card');
  await form.getByRole('button', { name: '+ Add another complaint' }).click();
  await formFitsPhone(form, 'Open Job Card');
  await noSidewaysScroll(page, '/workshop/job-cards');
});

test('approving the estimate and recording a payment on a phone', async ({ page }) => {
  test.skip(!FINANCE_ON, FINANCE_OFF);
  test.skip(!S.url, 'needs the Job Card from the estimate test');
  // The job's supervisor also holds the Owner role: checking the estimate is its final approval too.
  await as(page, SUPERMANAGER);
  await open(page, S.url);
  await submitEstimate(page);
  await page.getByRole('button', { name: 'Approve estimate' }).click();
  await expect(card(page, 'Estimate').getByText('Approved', { exact: true })).toBeVisible();
  await as(page, 'front-desk');
  await open(page, S.url);
  await notifyCustomer(page);

  await as(page, 'accounts');
  await open(page, S.url);
  const pay = jcForm(page, 'Record payment');
  await pay.scrollIntoViewIfNeeded();
  await formFitsPhone(pay, 'Record payment');
  // Typing an amount shows one more field; it fits too.
  await pay.locator('select').first().selectOption('OTHER');
  await formFitsPhone(pay, 'Record payment (other amount)');
  await pay.locator('select').first().selectOption('DEPOSIT');
  await recordPayment(page, 'DEPOSIT');
  await noSidewaysScroll(page, S.url);
});

test('busy pages do not scroll sideways on a phone', async ({ page }) => {
  const customer = await db().customer.findUniqueOrThrow({ where: { email: CUSTOMER.email }, select: { id: true } });
  const visits: { who: string; urls: string[] }[] = [
    { who: 'front-desk', urls: ['/reminders', '/mail', '/workshop/job-cards', '/workshop/customers', '/workshop/vehicles', '/crm', `/crm/customers/${customer.id}`, `/crm/customers/${customer.id}?tab=jobs`, '/notifications'] },
    // Refunds and business analytics are Money's, and parts requests and the store are the parts store's: refused while they are off.
    { who: 'owner', urls: [...(FINANCE_ON ? ['/workshop/refunds'] : []), ...(STORE_ON ? ['/workshop/parts-requests'] : []), ...(FINANCE_ON ? ['/analytics'] : ['/workshop/ready-to-invoice'])] },
    ...(STORE_ON ? [{ who: 'store-keeper', urls: ['/inventory/parts', '/inventory/goods-receipts'] }] : []),
    { who: 'owner', urls: ['/settings', '/settings/enyo', '/enyo/learning', '/users', '/roles', '/structure', '/audit-logs'] },
  ];
  if (S.url) visits[0]!.urls.unshift(S.url);
  for (const { who: role, urls } of visits) {
    await as(page, role);
    for (const url of urls) {
      await page.goto(url);
      await page.locator('main h1').first().waitFor({ timeout: 20_000 });
      await expectHealthy(page, url);
      expect(page.url(), `${role} opens ${url}`).not.toMatch(/access-denied/);
      await noSidewaysScroll(page, url);
    }
  }
});
