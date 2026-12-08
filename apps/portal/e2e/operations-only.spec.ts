import { test, expect, type Page } from '@playwright/test';
import { as, expectNoUrlError, latestMail, settledMail, open, uniq, waitOutcome } from './helpers';
import { PORTAL_CUSTOMER, who } from './people';
import { openJobCard, supervisorApproves, assignTechnician, technicianAccepts, expectStatus, jobNumber, jcForm, flowStep, setJobPeople, skipInspection } from './workflows';
import { websiteUp, customerSignedIn, portal } from './customer';
import { FINANCE_ON, STORE_ON } from './edition';
import { db, freshVehicle } from './db';

/**
 * The operations-only edition (packages/utils/src/edition.ts): finance and
 * stock are kept in QuickBooks Desktop, so EJO holds no amount and no stock.
 *
 *  - Every money and stock page, printout and download is refused on the
 *    server for every role (the Owner included): a pasted link lands on
 *    "Access denied".
 *  - No amount (₦) on the pages people use every day.
 *  - The Job Card's links to QuickBooks: the parts needed (technician), the
 *    QuickBooks estimate and invoice numbers and the Ready to invoice list
 *    (Accounts and the Owner only).
 *  - The customer portal shows progress, never an amount.
 */
test.skip(FINANCE_ON || STORE_ON, 'Only for the operations-only edition (money and inventory switched off)');

const X = 'e2e-not-a-real-id';

/** Every money and stock address, typed in. */
const MONEY_PAGES = [
  '/money/statements', `/money/statements/${X}`, '/money/credit-notes', '/money/quickbooks', `/money/quickbooks/exports/${X}`,
  // (Analytics is the Owner / GMD's Workshop analytics in this edition, no money: covered by role-matrix.spec.ts.)
  '/settings/quickbooks', '/workshop/refunds',
  `/print/invoices/${X}`, `/print/receipts/${X}`, `/print/refunds/${X}`, `/print/job-cards/${X}/estimate`,
];
const STOCK_PAGES = [
  '/inventory', '/inventory/parts', `/inventory/parts/${X}`, '/inventory/part-types', '/inventory/stock-counts', '/inventory/stock-counts/new',
  '/inventory/goods-receipts', '/inventory/goods-receipts/new', '/inventory/pricing', '/inventory/suppliers', '/inventory/reports',
  '/inventory/analytics', '/inventory/estimate-matching', '/inventory/counter-sales', '/inventory/counter-sales/new',
  '/workshop/parts-requests', `/workshop/parts-requests/${X}`, `/print/parts-requests/${X}`, '/warranty/claims',
];
/** Downloads: refused (never a file). */
const MONEY_DOWNLOADS = [
  `/api/credit-notes/${X}/pdf`, `/api/customers/${X}/statement`, `/api/customers/${X}/fleet-report`, `/api/counter-sales/${X}/pdf`,
  '/api/quickbooks/connect', `/api/quickbooks/exports/${X}/file.iif`,
];

const ROLES = ['front-desk', 'workshop-supervisor', 'technician', 'store-keeper', 'security', 'accounts', 'owner'] as const;

async function expectDenied(page: Page, url: string, role: string) {
  await page.goto(url);
  await expect(page, `${role}: ${url}`).toHaveURL(/\/access-denied/);
  await expect(page.getByRole('heading', { level: 1, name: "You don't have access to this page" }), `${role}: ${url}`).toBeVisible();
}

const AMOUNT = /₦\s?\d|NGN\s?\d/;

for (const role of ROLES) {
  test(`${role}: every money and stock page, printout and download is refused`, async ({ page, request }) => {
    test.setTimeout(240_000);
    await as(page, role);
    for (const url of [...MONEY_PAGES, ...STOCK_PAGES]) await expectDenied(page, url, role);
    // The edition's own wording: switched off, kept in QuickBooks.
    await page.goto('/money/statements');
    await expect(page.getByText(/kept in QuickBooks Desktop/)).toBeVisible();
    // …without naming the money feature itself.
    await expect(page.getByText(/what customers owe/)).toHaveCount(0);
    // Downloads carry no file: a refusal, a 404 or the sign-in, never a 200 with a document.
    for (const url of MONEY_DOWNLOADS) {
      const res = await page.request.get(url, { maxRedirects: 0 });
      expect(res.status(), `${role}: ${url}`).not.toBe(200);
      expect(res.headers()['content-type'] ?? '', `${role}: ${url}`).not.toMatch(/pdf|csv|spreadsheet|octet-stream/);
    }
    void request;
    // Nothing in the menu leads there.
    await page.goto('/dashboard');
    const nav = page.locator('nav').first();
    // Workshop Analytics (no money) is the Owner / GMD's: only theirs in the menu.
    for (const href of ['/money', '/inventory', ...(role === 'owner' ? [] : ['/analytics']), '/workshop/refunds', '/workshop/parts-requests']) {
      await expect(nav.locator(`a[href^="${href}"]`), `${role}: menu link ${href}`).toHaveCount(0);
    }
  });

  test(`${role}: no amount on the everyday pages`, async ({ page }) => {
    test.setTimeout(180_000);
    await as(page, role);
    const pages = ['/dashboard', '/workshop/job-cards', '/workshop/vehicles', '/crm', '/approvals', '/search?q=JC', '/notifications', '/security', '/workshop/service-tracker'];
    for (const url of pages) {
      await page.goto(url);
      // Let a page that sends this role elsewhere finish before the next address.
      await page.waitForLoadState('networkidle').catch(() => {});
      const body = (await page.locator('main').first().textContent().catch(() => '')) ?? '';
      expect(body, `${role}: ${url}`).not.toMatch(AMOUNT);
    }
  });
}

test.describe.serial('the Job Card and QuickBooks', () => {
  const S = { url: '', id: '', number: '', plate: '' };

  test('the technician lists the parts needed; no price anywhere', async ({ page }) => {
    test.setTimeout(240_000);
    await as(page, 'front-desk');
    const plate = (await freshVehicle('OPS')).plate;
    S.plate = plate;
    S.url = await openJobCard(page, { plate, complaint: 'Grinding noise from the front wheels' });
    S.id = S.url.split('/').pop()!;
    S.number = await jobNumber(page);
    // The Job Card number is the first thing on the page.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(S.number);
    // Front Desk: no QuickBooks panel.
    await expect(page.getByTestId('quickbooks-panel')).toHaveCount(0);
    await supervisorApproves(page, S.url);
    await assignTechnician(page);
    await technicianAccepts(page, S.url);
    // The technician works on the vehicle: no customer phone, address or customer messages.
    await expect(page.locator('main dt', { hasText: /^Contact$/ })).toHaveCount(0);
    await expect(page.getByTestId('job-card-notice-whatsapp')).toHaveCount(0);
    const parts = page.getByTestId('parts-needed-panel');
    await expect(parts).toBeVisible();
    const name = `Front brake pads ${uniq()}`;
    await parts.getByTestId('part-need-name').fill(name);
    await parts.getByTestId('part-need-qty').fill('2');
    await parts.getByTestId('part-need-note').fill('Genuine only');
    await parts.getByRole('button', { name: 'Add part' }).click();
    await page.waitForURL(/status=part_added/);
    await expect(page.getByTestId('parts-needed-panel').getByText(name)).toBeVisible();
    // The work starts once the inspection is done or skipped: no estimate, no deposit.
    await expect(page.getByTestId('flow-step').and(page.locator('[data-key="inspection"]'))).toHaveAttribute('data-state', 'current');
    await skipInspection(page, 'Brake noise only: no inspection needed');
    await expect(page.locator('[data-testid="flow-step"][data-key="inspection"]')).toHaveAttribute('data-state', 'skipped');
    // "Parts needed (1)" goes to the list on the page; the badge names the flow's step.
    await expect(page.getByTestId('job-status')).toContainText('Parts needed');
    await page.getByTestId('flow-parts-link').click();
    await expect(page).toHaveURL(/#parts-needed$/);
    await flowStep(page, 'Start the work', { status: 'In Progress' });
    await expect(page.locator('[data-testid="flow-step"][data-key="work"]')).toHaveAttribute('data-state', 'current');
    await expect(page.locator('main')).not.toContainText(AMOUNT);
    await expect(page.getByTestId('quickbooks-panel')).toHaveCount(0);
  });

  test('finished work appears on Ready to invoice for Accounts; the invoice number takes it off', async ({ page }) => {
    test.setTimeout(240_000);
    await as(page, 'technician');
    await open(page, S.url);
    // The technician's own last step; the supervisor (or the desk) marks it ready.
    await expect(page.getByTestId('job-flow').getByRole('button', { name: 'Ready for collection' })).toHaveCount(0);
    await flowStep(page, 'Work done: ready for the final checks', { status: 'Quality Check' });
    await as(page, 'workshop-supervisor');
    await open(page, S.url);
    await flowStep(page, 'Ready for collection', { status: 'Ready for Collection' });
    await expect(page.locator('[data-testid="flow-step"][data-key="invoice"]')).toHaveAttribute('data-state', 'current');

    // Front Desk, the supervisor, the technician, the store keeper and security: no Ready to invoice.
    for (const role of ['front-desk', 'workshop-supervisor', 'technician', 'store-keeper', 'security'] as const) {
      await as(page, role);
      await expectDenied(page, '/workshop/ready-to-invoice', role);
    }

    await as(page, 'accounts');
    await page.goto('/workshop/ready-to-invoice');
    const list = page.getByTestId('ready-to-invoice');
    await expect(list.getByText(S.number)).toBeVisible();
    await expect(page.locator('main')).not.toContainText(AMOUNT);
    // Accounts reads the parts needed and enters the QuickBooks numbers.
    await open(page, S.url);
    await expect(page.getByTestId('parts-needed-panel')).toContainText('Genuine only');
    const qb = page.getByTestId('quickbooks-panel');
    await qb.getByTestId('qb-estimate-no').fill('EST-9001');
    await qb.getByTestId('qb-invoice-no').fill('INV-9001');
    await qb.getByRole('button', { name: 'Save QuickBooks numbers' }).click();
    await page.waitForURL(/status=quickbooks_saved/);
    await expect(page.getByTestId('qb-invoice-no')).toHaveValue('INV-9001');
    // "QuickBooks reference": both numbers optional, and who changed them last, with the date (DD/MM/YYYY).
    await expect(qb.getByRole('heading', { name: 'QuickBooks reference' })).toBeVisible();
    await expect(qb.getByLabel('Estimate number (optional)')).toBeVisible();
    await expect(qb.getByLabel('Invoice number (optional)')).toBeVisible();
    await expect(qb.getByTestId('qb-last-changed')).toHaveText(/^Last changed by .+ on \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    await expect(qb).not.toContainText('₦');
    await page.goto('/workshop/ready-to-invoice');
    await expect(page.getByTestId('ready-to-invoice').getByText(S.number)).toHaveCount(0);
    // Stored on the Job Card, with who and when.
    const row = await db().jobCard.findUnique({ where: { id: S.id }, select: { quickbooksEstimateNo: true, quickbooksInvoiceNo: true, quickbooksUpdatedById: true } });
    expect(row?.quickbooksEstimateNo).toBe('EST-9001');
    expect(row?.quickbooksInvoiceNo).toBe('INV-9001');
    expect(row?.quickbooksUpdatedById).toBeTruthy();

    // The Owner sees the numbers too; Front Desk does not.
    await as(page, 'owner');
    await open(page, S.url);
    await expect(page.getByTestId('qb-invoice-no')).toHaveValue('INV-9001');
    await as(page, 'front-desk');
    await open(page, S.url);
    await expect(page.getByTestId('quickbooks-panel')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('INV-9001');
    await expectStatus(page, 'Ready for Collection');

    // The news that the QuickBooks numbers were set reaches the Owner, never the technician on the job.
    const news = `/notifications?tab=activity&show=all&q=${encodeURIComponent(S.number)}`;
    await as(page, 'owner');
    await open(page, news);
    await expect(page.locator('main')).toContainText(`Job card QuickBooks numbers set — ${S.number}`);
    await as(page, 'technician');
    await open(page, news);
    await expect(page.locator('main')).toContainText(S.number);
    await expect(page.locator('main')).not.toContainText('QuickBooks numbers set');
  });

  test('invoiced: Front Desk records the collection in one step (no Owner step), and the vehicle leaves through the gate; no money step', async ({ page }) => {
    test.setTimeout(240_000);
    await as(page, 'front-desk');
    await open(page, S.url);
    await expect(page.getByText(/collect the balance/i)).toHaveCount(0);
    // The QuickBooks invoice number is on: no reason is asked.
    const collect = page.getByTestId('flow-collect');
    await expect(collect.locator('input[name="reason"]')).toHaveCount(0);
    await flowStep(page, 'Collected and closed', { collectedBy: 'Ada Customer (driver)', status: 'Checked Out' });
    await expect(page.getByTestId('flow-closed')).toContainText('Collected by Ada Customer (driver)');
    expect(await db().closeRequest.count({ where: { jobCardId: S.id, status: 'PENDING' } })).toBe(0);
    await expect(page.locator('main')).not.toContainText(AMOUNT);
    await as(page, 'security');
    await page.goto(`/security/vehicles?q=${encodeURIComponent(S.plate)}`);
    await page.getByRole('row').filter({ hasText: S.plate }).getByRole('link', { name: 'Confirm exit' }).click();
    await page.waitForURL(/\/security\/vehicles\/release\//);
    await expect(page.locator('main')).not.toContainText(AMOUNT);
    await page.getByRole('button', { name: 'Confirm exit' }).click();
    await waitOutcome(page, /\/security\/vehicles\/exits\/[^/?]+\?status=vehicle_out/);
    expect(await db().jobCard.count({ where: { id: S.id, status: 'CHECKED_OUT' } })).toBe(1);
  });
});

test('a cancellation: the Owner approves with no refund to authorise; the vehicle is handed back and can come in again', async ({ page }) => {
  test.setTimeout(240_000);
  await as(page, 'front-desk');
  const plate = (await freshVehicle('OPX')).plate;
  const url = await openJobCard(page, { plate, complaint: 'Customer wants a second opinion first' });
  await supervisorApproves(page, url);
  await as(page, 'front-desk');
  await open(page, url);
  const req = jcForm(page, 'Request cancellation');
  await req.locator('textarea[name="reason"]').fill('Customer decided to repair elsewhere');
  await req.locator('input[name="confirmRequest"]').check();
  await req.getByRole('button', { name: 'Request cancellation' }).click();
  await expect(page.getByRole('button', { name: 'Request cancellation' })).toHaveCount(0);
  await as(page, 'owner');
  await open(page, url);
  const box = page.locator('#cancellation-request');
  await expect(box).toContainText('Customer decided to repair elsewhere');
  await expect(box).not.toContainText(/refund|paid|₦/i);
  await box.getByRole('button', { name: 'Approve cancellation' }).click();
  await expectStatus(page, 'Cancelled');
  await expect(page.getByText(/Refund Due/)).toHaveCount(0);
  await as(page, 'front-desk');
  await open(page, url);
  const handBack = jcForm(page, 'Hand vehicle back');
  await handBack.locator('input[name="collectedByName"]').fill('Ada Customer (driver)');
  await handBack.getByRole('button', { name: 'Hand vehicle back' }).click();
  await expectStatus(page, 'Checked Out');
  const again = await openJobCard(page, { plate, complaint: 'Came back after all' });
  expect(again).not.toBe(url);
});

test('the customer portal shows progress, never an amount', async ({ page, request }) => {
  test.skip(!(await websiteUp(request)), 'The customer website is not running');
  test.setTimeout(180_000);
  await customerSignedIn(page, PORTAL_CUSTOMER);
  for (const path of ['/dashboard', '/dashboard/services', '/dashboard/vehicles', '/dashboard/notifications', '/dashboard/support', '/dashboard/fleet-report', '/dashboard/profile']) {
    await page.goto(portal(path));
    const body = (await page.locator('body').textContent()) ?? '';
    expect(body, path).not.toMatch(AMOUNT);
    expect(body, path).not.toMatch(/\b(Pay now|Balance due|Amount paid|Approve the estimate)\b/i);
    // Progress and support only: no money notes, and one workshop (never "your branch").
    expect(body, path).not.toMatch(/storage charges|Estimate and invoice|estimate and invoice|invoices and statements|your branch/i);
  }
  // Payments is gone: the address leads back to the overview.
  await page.goto(portal('/dashboard/payments'));
  await expect(page).toHaveURL(/\/customer-portal\/dashboard$/);
  await expect(page.getByRole('link', { name: 'Payments' })).toHaveCount(0);
  // An old invoice link (from an email) is a real 404, not a page sent with 200.
  const old = await page.goto(portal('/dashboard/services/jc/e2e-old-link/invoice'));
  expect(old?.status()).toBe(404);
});

test('old money records stay in the database and never show (hide, do not destroy)', async ({ page, request }) => {
  test.setTimeout(300_000);
  // A Job Card with an estimate, an invoice and a payment from before the switch (a fixture:
  // the app can no longer write them), for a customer of the portal.
  const plate = (await freshVehicle('OLD', { customerEmail: PORTAL_CUSTOMER.email, make: 'Kia', model: 'Sorento' })).plate;
  await as(page, 'front-desk');
  const url = await openJobCard(page, { plate, customer: PORTAL_CUSTOMER.name, complaint: 'Old money check' });
  const id = url.split('/').pop()!;
  const number = await jobNumber(page);
  const prisma = db();
  const jc = await prisma.jobCard.findUniqueOrThrow({ where: { id }, select: { branchId: true, customerId: true, branch: { select: { businessUnit: { select: { organisationId: true } } } } } });
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: who('owner').email }, select: { id: true } });
  const tag = uniq().replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase();
  const estimate = await prisma.estimate.create({ data: { jobCardId: id, createdById: owner.id, status: 'MANAGER_APPROVED' } });
  await prisma.estimateLineItem.create({ data: { estimateId: estimate.id, type: 'LABOUR', description: 'Old labour line', quantity: 1, unitPrice: 123456.78, amount: 123456.78, enteredById: owner.id } });
  const invoice = await prisma.invoice.create({ data: {
    invoiceNumber: `INV-OLD-${tag}`, organisationId: jc.branch.businessUnit.organisationId, branchId: jc.branchId, jobCardId: id, customerId: jc.customerId,
    subtotal: 123456.78, lineDiscounts: 0, discountAmount: 0, vatRate: 7.5, vatAmount: 9259.26, total: 132716.04, amountPaidAtIssue: 0, lines: [], issuedById: owner.id,
  } });
  const payment = await prisma.payment.create({ data: { jobCardId: id, amount: 50000, method: 'BANK_TRANSFER', recordedById: owner.id, receiptNumber: `RCT-OLD-${tag}` } });
  const FIGURES = /123,456|132,716|50,000|9,259|INV-OLD-|RCT-OLD-/;

  for (const role of ['owner', 'front-desk', 'workshop-supervisor', 'accounts'] as const) {
    await as(page, role);
    await open(page, url);
    const main = (await page.locator('main').first().textContent()) ?? '';
    expect(main, `${role}: the Job Card`).not.toMatch(AMOUNT);
    expect(main, `${role}: the Job Card`).not.toMatch(FIGURES);
    // The printable Job Card carries no amount either.
    await page.goto(`/print/job-cards/${id}`);
    expect((await page.locator('body').textContent()) ?? '', `${role}: the printout`).not.toMatch(FIGURES);
    // Search finds the Job Card, never the invoice or the receipt.
    await page.goto(`/search?q=${encodeURIComponent(`INV-OLD-${tag}`)}`);
    expect((await page.locator('main').first().textContent()) ?? '', `${role}: search`).not.toMatch(/INV-OLD-|132,716/);
    for (const u of [`/print/invoices/${invoice.id}`, `/print/receipts/${payment.id}`, `/print/job-cards/${id}/estimate`]) await expectDenied(page, u, role);
  }
  // The customer's own page in Customers: no spend, no balance, no payments.
  await as(page, 'front-desk');
  await page.goto(`/crm/customers/${jc.customerId}`);
  expect((await page.locator('main').first().textContent()) ?? '').not.toMatch(FIGURES);

  // The customer portal: the job's progress, never the amount or the invoice.
  if (await websiteUp(request)) {
    await page.context().clearCookies();
    await customerSignedIn(page, PORTAL_CUSTOMER);
    await page.goto(portal(`/dashboard/services/jc/${id}`));
    await expect(page.getByText(number).first()).toBeVisible();
    const body = (await page.locator('body').textContent()) ?? '';
    expect(body).not.toMatch(AMOUNT);
    expect(body).not.toMatch(FIGURES);
    // No "Estimate and invoice" note either: the page is about the vehicle's progress.
    expect(body).not.toMatch(/estimate|invoice/i);
    // The invoice page is simply not there: a real 404 ("Page not found"), with no invoice number or amount.
    const res = await page.goto(portal(`/dashboard/services/jc/${id}/invoice`));
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(`INV-OLD-${tag}`);
    await expect(page.locator('body')).not.toContainText(FIGURES);
  }

  // Nothing was deleted.
  expect(await prisma.invoice.count({ where: { id: invoice.id } })).toBe(1);
  expect(await prisma.payment.count({ where: { id: payment.id } })).toBe(1);
  expect(await prisma.estimateLineItem.count({ where: { estimateId: estimate.id } })).toBe(1);
});

/**
 * Front Desk runs the whole job, even with the Workshop Supervisor and
 * Technician roles switched on: every step that is theirs asks Front Desk
 * for a short reason and is recorded as done on their behalf. Nobody else
 * signs in.
 */
test('Front Desk does every step on behalf of the supervisor and technician, with reasons in the history', async ({ page, request }) => {
  test.setTimeout(300_000);
  const tech = who('technician');
  const sup = who('workshop-supervisor');
  await as(page, 'front-desk');
  const plate = (await freshVehicle('FDC')).plate;
  const url = await openJobCard(page, { plate, complaint: 'Car pulls to the left' });
  const id = url.split('/').pop()!;
  // No approval and nothing to accept: the desk writes their names on the Job Card.
  await expect(page.locator('#review-approval')).toHaveCount(0);
  await expect(page.locator('#technician-response')).toHaveCount(0);
  await setJobPeople(page, { supervisor: sup, technician: tech });
  await expect(page.getByTestId('job-people').locator('select[name="technicianId"]')).toHaveValue(/.+/);

  await skipInspection(page, 'customer in a hurry');
  // Each step of theirs asks for a reason naming whose step it is.
  await expect(page.getByTestId('job-flow').getByText(`Reason: you are doing this for the Technician (${tech.name})`).first()).toBeVisible();
  await flowStep(page, 'Start the work', { reason: 'technician on another job', status: 'In Progress' });
  await flowStep(page, 'Waiting for parts', { reason: 'covering: parts', status: 'Awaiting Parts' });
  await flowStep(page, 'Parts arrived: carry on with the work', { reason: 'covering: parts arrived', status: 'In Progress' });
  // Ready passes through the technician's "work done" and the supervisor's sign-off: one reason, naming both.
  const ready = page.getByTestId('job-flow').locator('form').filter({ has: page.getByRole('button', { name: 'Ready for collection' }) });
  await expect(ready.getByText(`Reason: you are doing this for the Technician (${tech.name}) and the Workshop Supervisor (${sup.name})`)).toBeVisible();
  await expect(ready.locator('input[name="reason"], input[name="technicianReason"]')).toHaveCount(1);
  await flowStep(page, 'Ready for collection', { reason: 'both at the dealer today', status: 'Ready for Collection' });
  // Each step is recorded for its own person, with the one reason against both.
  const hops = await db().auditLog.findMany({ where: { entityType: 'JobCard', entityId: id, action: 'job_card.status_updated' }, select: { metadata: true } });
  const hop = (to: string) => hops.map((h) => h.metadata as { to?: string; onBehalf?: { ofRole?: string; reason?: string } }).find((m) => m.to === to);
  expect(hop('QUALITY_CHECK')?.onBehalf).toMatchObject({ ofRole: 'Technician', reason: 'both at the dealer today' });
  expect(hop('COMPLETED')?.onBehalf).toMatchObject({ ofRole: 'Workshop Supervisor', reason: 'both at the dealer today' });
  // Collected before Accounts' QuickBooks invoice number: the desk says why.
  const job = await db().jobCard.findUniqueOrThrow({ where: { id }, select: { jobNumber: true, customer: { select: { email: true } } } });
  // The earlier steps' emails are sent after the page answers: let them all land, then count only what collection adds.
  if (job.customer.email) await latestMail(request, job.customer.email, new RegExp(`Your vehicle is ready for collection — Job Card ${job.jobNumber}`));
  const before = job.customer.email ? await settledMail(request, job.customer.email, job.jobNumber) : new Map<string, string>();
  const sentBefore = Date.now();
  await flowStep(page, 'Collected and closed', { collectedBy: 'Ada Customer (driver)', reason: 'customer sent a driver to collect it', status: 'Checked Out' });
  // One email to the customer: "collected, thank you" (it says the job is closed). "How did we do?" waits for the next morning.
  if (job.customer.email) {
    const mail = await latestMail(request, job.customer.email, new RegExp(`Collected, thank you — Job Card ${job.jobNumber} is closed`), { since: sentBefore });
    expect(mail.html).toContain('is now closed');
    const after = await settledMail(request, job.customer.email, job.jobNumber);
    expect([...after].filter(([mid]) => !before.has(mid)).map(([, subject]) => subject)).toEqual([`Collected, thank you — Job Card ${job.jobNumber} is closed`]);
    expect(await db().auditLog.count({ where: { action: 'job_card.rating_requested', entityId: id } })).toBe(0);
  }

  // The history says who did it, for whom, and why.
  const audit = await db().auditLog.findMany({ where: { entityType: 'JobCard', entityId: id }, select: { action: true, metadata: true } });
  const covered = audit.filter((a) => a.metadata && typeof a.metadata === 'object' && 'onBehalf' in (a.metadata as object));
  expect(covered.map((a) => a.action)).toEqual(expect.arrayContaining(['job_card.status_updated', 'job_card.collected_before_invoice']));
  expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['job_card.people_set', 'vehicle_inspection.skipped']));
  await open(page, url);
  // The history shows the latest entries first; open it all.
  const more = page.getByText(/Show all \d+ entries/);
  if (await more.count()) await more.first().click();
  await expect(page.locator('main')).toContainText('Done by Front Desk on behalf of the Technician');
  await expect(page.locator('main')).toContainText('Done by Front Desk on behalf of the Workshop Supervisor');
  await expect(page.locator('main')).toContainText('both at the dealer today');
  await expect(page.locator('main')).toContainText('customer sent a driver to collect it');

  // A technician who logs in sees only their own jobs.
  await as(page, 'front-desk');
  const other = await openJobCard(page, { plate: (await freshVehicle('FDD')).plate, complaint: 'Not for this technician' });
  const otherNumber = await jobNumber(page);
  await as(page, tech);
  await page.goto('/workshop/job-cards');
  await expect(page.locator('main')).not.toContainText(otherNumber);
  await page.goto(other);
  await expect(page.locator('main')).not.toContainText(otherNumber);
});


/** Staff with no login can be put on a job (as on the paper job card); their steps need no reason and nobody is emailed. */
test('a technician with no login: picked from the staff list, steps taken at the desk with no reason asked', async ({ page }) => {
  test.setTimeout(240_000);
  const prisma = db();
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: who('owner').email }, select: { organisationId: true, branchId: true } });
  const name = `Musa Workshop ${uniq()}`;
  await prisma.user.create({ data: { fullName: name, email: `nologin-${uniq().replace(/[^a-z0-9]/gi, '')}@staff.invalid`, organisationId: owner.organisationId, branchId: owner.branchId, accountType: 'EMPLOYEE', isActive: true } });
  await as(page, 'front-desk');
  const url = await openJobCard(page, { plate: (await freshVehicle('NLG')).plate, complaint: 'Oil change' });
  const id = url.split('/').pop()!;
  const people = page.getByTestId('job-people');
  await people.locator('summary').click();
  await expect(people.locator('select[name="technicianId"] option', { hasText: `${name}` })).toContainText('(no login)');
  await setJobPeople(page, { technician: { ...who('technician'), name } });
  await skipInspection(page);
  await expect(page.getByTestId('job-flow').locator('input[name="reason"]')).toHaveCount(0);
  await flowStep(page, 'Start the work', { status: 'In Progress' });
  const row = await prisma.auditLog.findFirst({ where: { entityType: 'JobCard', entityId: id, action: 'job_card.status_updated' }, orderBy: { createdAt: 'desc' }, select: { metadata: true } });
  expect(JSON.stringify(row?.metadata ?? {})).toContain('Recorded at the desk (no login)');
});

/** The inspection: Complete keeps the edit made just before it; cancelling asks first and is gone once complete. */
test('the inspection: Complete saves the pending checklist edits; Cancel needs a confirmation and is not offered once complete', async ({ page }) => {
  test.setTimeout(180_000);
  await as(page, 'front-desk');
  const url = await openJobCard(page, { plate: (await freshVehicle('INS')).plate, complaint: 'Check before the long trip' });
  const id = url.split('/').pop()!;
  // One way in to the inspection on the Job Card (the flow's button).
  await expect(page.getByRole('link', { name: 'Start or skip the inspection' })).toHaveCount(0);
  await page.getByTestId('flow-inspect').click();
  await page.waitForURL(/\/inspection$/);
  await page.getByRole('button', { name: 'Start Inspection' }).click();
  await expect(page.locator('select[aria-label="Severity"]').first()).toBeVisible();
  // Cancelling asks first: the box must be ticked.
  const cancel = page.getByTestId('inspection-cancel');
  await cancel.locator('summary').click();
  await expect(cancel).toContainText('This deletes the whole checklist');
  // An edit, then straight to Complete (no Save first).
  const first = page.locator('select[aria-label="Severity"]').first();
  const itemId = ((await first.getAttribute('name')) ?? '').replace('severity-', '');
  await first.selectOption('ATTENTION');
  await page.getByRole('button', { name: 'Complete Inspection' }).click();
  await waitOutcome(page, /status=completed|error=/);
  expectNoUrlError(page);
  const item = await db().vehicleInspectionItem.findUniqueOrThrow({ where: { id: itemId }, select: { severity: true } });
  expect(item.severity).toBe('ATTENTION');
  await expect(page.getByTestId('inspection-cancel')).toHaveCount(0);
  // One link back to the Job Card, and no estimate wording.
  await expect(page.locator('main').getByRole('link', { name: /Back to/ })).toHaveCount(1);
  await expect(page.locator('main')).not.toContainText(/estimate/i);
  expect(await db().vehicleInspection.count({ where: { jobCardId: id, status: 'COMPLETED' } })).toBe(1);
});
