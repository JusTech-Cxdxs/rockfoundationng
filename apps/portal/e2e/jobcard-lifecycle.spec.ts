import { test, expect } from '@playwright/test';
import { CUSTOMER, SEED_PARTS, SUPERMANAGER, who } from './people';
import { as, open, eventually, bellText, countMail, expectAuditEntry, expectNoUrlError, latestMail, readStock, waitOutcome } from './helpers';
import { db, freshVehicle, idOfPart, journalDiagnosis, paymentsOn } from './db';
import {
  addLine, assignTechnician, expectStatus, jobNumber, jcForm, nextStep, notifyCustomer, openJobCard, recordPayment,
  requestStoreMatching, statusPanel, storeMatchesAll, submitEstimate, supervisorApproves, supervisorApprovesEstimate, technicianAccepts,
} from './workflows';
import { FINANCE_ON, FINANCE_OFF } from './edition';

/**
 * One Job Card, A to Z, by the people who really do each step:
 * front desk opens → supervisor (who is ALSO the Owner) approves and assigns
 * → technician accepts and drafts the estimate (Store Part + outside part)
 * → supervisor prices labour + sundry → Store matches the part → submitted,
 * approved by the supervisor → the same person may NOT give the Owner's
 * final approval (segregation of duties) → another Owner does → front desk
 * notifies the customer (email in Mailpit) → Finance records the 70% deposit
 * (a double click records ONE payment) → In Progress → parts request:
 * supervisor → Store reserves → Store releases (stock moves) → quality
 * check → completed → ready → balance paid → close requested → Owner
 * approves → checked out. Audit trail and notifications checked on the way.
 * With the Store switched off (edition.ts) the brake pads are an outside part
 * the technician prices, and the parts request steps are skipped.
 */
test.describe.configure({ mode: 'serial' });
// The estimate, deposit and balance steps: the operations-only lifecycle (no money step) is in operations-only.spec.ts.
test.skip(!FINANCE_ON, FINANCE_OFF);

const S = { url: '', id: '', number: '', plate: '', partUrl: '', stockBefore: { onHand: 0, reserved: 0 }, prsUrl: '', eprUrl: '' };

test.beforeAll(async () => {
  const v = await freshVehicle('JCL');
  S.plate = v.plate;
  S.partUrl = `/inventory/parts/${await idOfPart(SEED_PARTS.brakePads.number)}`;
});

test('front desk opens the Job Card; the supervisor approves and assigns; the technician accepts', async ({ page }) => {
  await as(page, 'front-desk');
  S.url = await openJobCard(page, { plate: S.plate, supervisor: SUPERMANAGER, complaint: 'Grinding noise from the front brakes' });
  S.id = S.url.split('/').pop()!;
  S.number = await jobNumber(page);
  await expect(page.getByText('Awaiting Supervisor Approval').first()).toBeVisible();
  await expect(page.getByText('Grinding noise from the front brakes')).toBeVisible();

  await supervisorApproves(page, S.url, SUPERMANAGER);
  await assignTechnician(page);
  await test.step('the technician sees the assignment in the bell', async () => {
    await as(page, 'technician');
    // The bell's summary is refreshed on a timer (and shared by every tab of this person).
    await eventually(page, async () => expect(await bellText(page)).toContain(S.number));
  });
  await technicianAccepts(page, S.url);
  await expect(page.getByText('Accepted', { exact: true })).toBeVisible();
});

test(`the estimate is drafted by the technician and the supervisor, and Store prices the part`, async ({ page }) => {
  await as(page, 'technician');
  await open(page, S.url);
  await test.step('a technician cannot price labour (the supervisor does)', async () => {
    const form = page.locator('form').filter({ has: page.locator('select[name="type"]') });
    await form.locator('select[name="type"]').selectOption('LABOUR');
    await expect(form.locator('input[name="unitPrice"]')).toHaveCount(0);
    await expect(form.getByText('Priced by supervisor')).toBeVisible();
  });
  // The pads come from the Store.
  await addLine(page, { type: 'STORE_PART', partType: SEED_PARTS.brakePads.type, qty: 2 });
  await addLine(page, { type: 'EXTERNAL_PART', description: 'Brake disc skimming (outside machine shop)', price: 8000 });
  await expect(page.getByText('Awaiting Store match')).toBeVisible();
  // Submission is held until Store has priced the part.
  await expect(page.getByRole('button', { name: 'Submit for validation' })).toHaveCount(0);

  await as(page, SUPERMANAGER);
  await open(page, S.url);
  await addLine(page, { type: 'LABOUR', description: 'Front brake overhaul', price: 20000 });
  await addLine(page, { type: 'SUNDRY', description: 'Brake cleaner and consumables', price: 1500 });
  await test.step('only one Sundry line is allowed', async () => {
    const form = page.locator('form').filter({ has: page.locator('select[name="type"]') });
    await expect(form.locator('select[name="type"] option[value="SUNDRY"]')).toHaveCount(0);
  });
  await requestStoreMatching(page);
  await storeMatchesAll(page, S.id, who('store-keeper'));

  await as(page, SUPERMANAGER);
  await open(page, S.url);
  await expect(page.getByText(`Matched: ${SEED_PARTS.brakePads.name}`).first()).toBeVisible();
  // 2 × 15,000 + 8,000 + 20,000 + 1,500 = 59,500
  await expect(page.getByText('Total Estimate').locator('..')).toContainText('₦59,500.00');
});

test('the Owner checking the estimate gives the final approval in the same step; the customer is notified by email', async ({ page, request }) => {
  // The supervisor here also holds the Owner role: their check is the Owner's approval
  // (lib/money/rules.ts ownerMustApprove; a discount above the limit still needs the Owner's explicit tick).
  await as(page, SUPERMANAGER);
  await open(page, S.url);
  await submitEstimate(page);
  await test.step('the Owner, checking it as its supervisor, approves it once and for all', async () => {
    await page.getByRole('button', { name: 'Approve estimate' }).click();
    await expect.poll(async () => (await db().estimate.findUniqueOrThrow({ where: { jobCardId: S.id }, select: { status: true } })).status).toBe('MANAGER_APPROVED');
    await expect(page.getByRole('button', { name: 'Approve as Owner' })).toHaveCount(0);
    expectNoUrlError(page);
    const audit = await db().auditLog.findMany({ where: { entityType: 'JobCard', entityId: S.id, action: { in: ['estimate.approved', 'estimate.manager_approved'] } }, select: { action: true } });
    expect(audit.map((a) => a.action).sort()).toEqual(['estimate.approved', 'estimate.manager_approved']);
  });
  const toFrontDesk = await latestMail(request, who('front-desk').email, new RegExp(`${S.number} approved — ready to send`));
  expect(toFrontDesk.subject).toContain(S.number);

  await as(page, 'front-desk');
  await open(page, S.url);
  await notifyCustomer(page);
  const mail = await latestMail(request, CUSTOMER.email, new RegExp(`Estimate ready for ${S.number}\\b.*\\(${S.plate}\\)`));
  expect(mail.html).toContain(S.number);
  // The customer sees one combined figure — never the internal line types.
  expect(mail.html).not.toContain('STORE_PART');
  // Notified exactly once — the button is gone.
  await expect(page.getByRole('button', { name: 'Notify customer' })).toHaveCount(0);
});

test('Finance records the 70% deposit — a double click records ONE payment — and work starts', async ({ page, request }) => {
  await as(page, 'accounts');
  await open(page, S.url);
  await expectStatus(page, 'Awaiting Customer Approval');
  const form = jcForm(page, 'Record payment');
  await form.locator('select').first().selectOption('DEPOSIT');
  await form.getByRole('button', { name: 'Record payment' }).dblclick();
  await expectStatus(page, 'In Progress');
  await page.reload();
  await expect(page.getByText('Deposit Met — Balance Pending').first()).toBeVisible();
  expect(await paymentsOn(S.id), 'payments recorded for one deposit').toBe(1);
  await latestMail(request, CUSTOMER.email, new RegExp(`Payment received — Job Card ${S.number}`));
  // Refresh after the submit does not record it again.
  await page.reload();
  expect(await paymentsOn(S.id)).toBe(1);
});

test('parts: technician requests → supervisor approves → Store reserves → Store releases (stock moves)', async ({ page }) => {
  await as(page, 'store-keeper');
  S.stockBefore = await readStock(page, S.partUrl);

  await as(page, 'technician');
  await open(page, S.url);
  await page.getByRole('link', { name: '+ Request Store Parts' }).click();
  await expect(page.getByRole('heading', { name: 'Request Store Parts' })).toBeVisible();
  await page.getByRole('button', { name: 'Raise Parts Request' }).click();
  await waitOutcome(page, /status=parts_requested/);
  await expectStatus(page, 'Awaiting Parts');
  await page.getByRole('link', { name: /^PRS-/ }).first().click();
  await page.waitForURL(/\/workshop\/parts-requests\//);
  S.prsUrl = new URL(page.url()).pathname;

  await test.step('the Owner approves', async () => {
    await as(page, 'owner');
    await open(page, S.prsUrl);
    await page.getByRole('heading', { name: 'Workshop Supervisor approval' }).locator('..').getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Approved — now awaiting Store.')).toBeVisible();
  });
  await test.step('Store approves and reserves the stock', async () => {
    await as(page, 'store-keeper');
    await open(page, S.prsUrl);
    await page.getByRole('button', { name: 'Approve & Reserve' }).click();
    await expect(page.getByText('Approved and stock reserved — now ready for release.')).toBeVisible();
    const s = await readStock(page, S.partUrl);
    expect(s.onHand).toBe(S.stockBefore.onHand);
    expect(s.reserved).toBe(S.stockBefore.reserved + 2);
  });
  await test.step('Store releases to the technician', async () => {
    await open(page, S.prsUrl);
    await page.getByRole('button', { name: 'Release', exact: true }).click();
    await expect(page.getByText('Released.', { exact: true })).toBeVisible();
    const s = await readStock(page, S.partUrl);
    expect(s.onHand).toBe(S.stockBefore.onHand - 2);
    expect(s.reserved).toBe(S.stockBefore.reserved);
  });
  await test.step('the Job Card resumes', async () => {
    await open(page, S.url);
    await expectStatus(page, 'In Progress');
  });
});

test('quality check → completed → ready; balance paid; close approved; vehicle checked out', async ({ page, request }) => {
  await as(page, 'technician');
  await open(page, S.url);
  await nextStep(page, 'Work done — send to quality check', 'Quality Check');
  // The technician cannot sign off their own work.
  await expect(page.locator('#status-panel').getByRole('button', { name: /Passed quality check/ })).toHaveCount(0);

  await as(page, SUPERMANAGER);
  await open(page, S.url);
  await nextStep(page, 'Passed quality check — mark Completed', 'Completed');
  await nextStep(page, 'Mark Ready for Collection', 'Ready for Collection');
  await expect(page.getByText(/Next: collect the balance/)).toBeVisible();

  await as(page, 'accounts');
  await open(page, S.url);
  await recordPayment(page, 'REMAINING', 'CASH', 'Balance at collection');
  await expect(page.getByText('Paid in full — nothing further to record.')).toBeVisible();
  await expect(page.getByText('Payment Completed').first()).toBeVisible();
  expect(await paymentsOn(S.id)).toBe(2);
  await latestMail(request, CUSTOMER.email, new RegExp(`Payment received — Job Card ${S.number}`));

  await as(page, 'front-desk');
  await open(page, S.url);
  await page.getByRole('button', { name: 'Request close' }).click();
  await expect(page.getByText(/Close requested — waiting on the Owner.s approval\./)).toBeVisible();

  await as(page, 'owner');
  await open(page, S.url);
  await page.locator('#close-request').getByRole('button', { name: 'Approve close' }).click();
  await expectStatus(page, 'Closed');

  // Collection: the supervisor, technician or the Owner checks the vehicle out
  // (WAITING_ON.CLOSED on the Job Card page) — here the Owner at the counter.
  // Re-open (not reload) so the form is hydrated before the click.
  await open(page, S.url);
  const checkout = jcForm(page, 'Check out vehicle');
  await expect(checkout.locator('input[name="collectedByName"]')).toHaveValue(CUSTOMER.name);
  await checkout.getByRole('button', { name: 'Check out vehicle' }).click();
  await expect(statusPanel(page).locator('span').first()).toHaveText('Checked Out', { timeout: 30_000 });
  await expect(page.getByText(`collected by ${CUSTOMER.name}`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Vehicle Collection Receipt' })).toBeVisible();
  // Nothing left to do on a checked-out Job Card.
  await expect(page.getByRole('button', { name: 'Request cancellation' })).toHaveCount(0);
});

test('Security lets the collected vehicle out through the gate', async ({ page }) => {
  await as(page, 'security');
  await page.goto(`/security/vehicles?q=${encodeURIComponent(S.plate)}`);
  await expect(page.getByRole('heading', { name: 'Vehicles leaving', level: 1 })).toBeVisible();
  await page.getByRole('row').filter({ hasText: S.plate }).getByRole('link', { name: 'Confirm exit' }).click();
  await page.waitForURL(/\/security\/vehicles\/release\//);
  await expect(page.locator('main')).toContainText(S.plate);
  await expect(page.locator('input[name="collectedBy"]')).toHaveValue(CUSTOMER.name);
  await page.locator('input[name="notes"]').fill('Plate and VIN checked');
  await page.getByRole('button', { name: 'Confirm exit' }).click();
  await waitOutcome(page, /\/security\/vehicles\/exits\/[^/?]+\?status=vehicle_out/);
  await expect(page.getByText(/Exit recorded/)).toBeVisible();
});

test('the whole story is on the audit trail and in the Audit Logs', async ({ page }) => {
  await as(page, 'owner');
  await open(page, S.url);
  const trail = page.getByRole('heading', { name: 'Audit trail' }).locator('..');
  await trail.getByRole('button', { name: /^Show all/ }).click();
  for (const label of ['Job Card created', 'Job Card approved', 'Technician accepted assignment', 'Estimate submitted for validation', 'Estimate approved by the Owner', 'Customer notified of approved estimate', 'Payment recorded', 'Parts request released', 'Close requested', 'Left through the gate']) {
    await expect(trail.getByText(label).first(), label).toBeVisible();
  }
  await as(page, 'owner');
  await expectAuditEntry(page, S.number);
  // The printable estimate opens for the customer copy.
  const res = await page.goto(`/print/job-cards/${S.id}/estimate?variant=client`);
  expect(res?.status()).toBeLessThan(400);
  await expect(page.getByText(S.number).first()).toBeVisible();
  expect(await db().jobCard.count({ where: { id: S.id, status: 'CHECKED_OUT' } })).toBe(1);
  // Exactly one estimate email for this Job Card. The plate is in the subject too: a Job Card number
  // comes round again after the test database is rebuilt, while the mailbox may still hold older runs' mail.
  expect(await countMail(page.request, CUSTOMER.email, new RegExp(`Estimate ready for ${S.number}\\b.*\\(${S.plate}\\)`))).toBe(1);
});
