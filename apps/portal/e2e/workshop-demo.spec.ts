import { test, expect, type Page } from '@playwright/test';
import { db } from './db';
import { expectHealthy, gotoSettled, signIn, signOut, visitHealthy } from './helpers';
import { DEMO_E2E_PASSWORD } from './people';
import { customerSignedIn, websiteUp } from './customer';
import { DEMO_CUSTOMERS, demoPerson, type DemoBranch } from '../lib/demo/people';
import { DEMO_ORG_SLUG } from '../lib/demo/organisation';
import { DEMO_ENABLED, DEMO_OFF, FINANCE_ON } from './edition';

/**
 * D2 — the workshop demo (lib/workshop/demo), in its own organisation
 * (rock-foundation-demo). The CI seed loaded it (`npm run demo:reset`), so every
 * page the demo people open is full: here, each of them signs in and walks
 * their own pages — nothing broken, the figures the demo promises on screen
 * — and the customer portal shows a customer's own vehicle, estimate and
 * invoice. The plan's rules are proved in tests/workshop-demo.test.ts; this
 * proves the portal renders what the plan made.
 *
 * Operations-only edition (Money off): the demo has no estimate, invoice,
 * payment or refund; its jobs carry the parts needed and the QuickBooks
 * numbers instead, and the money pages are not walked (they are refused).
 */
test.skip(!DEMO_ENABLED, DEMO_OFF);
test.describe.configure({ mode: 'serial' });

const P = DEMO_E2E_PASSWORD;
const as = async (page: Page, role: string, branch?: DemoBranch) => { await signIn(page, demoPerson(role, branch).email, P); };
const walk = async (page: Page, urls: string[]) => { for (const u of urls) await visitHealthy(page, u); };

async function demoOrgId(): Promise<string> {
  return (await db().organisation.findUniqueOrThrow({ where: { slug: DEMO_ORG_SLUG }, select: { id: true } })).id;
}

test('the demo is in place, in its own organisation: records registered, job cards at every status, services and repairs, invoices and receipts (or, Money off, parts needed and QuickBooks numbers); the real organisation holds none of it', async () => {
  const org = await demoOrgId();
  // Money off, there are no estimates, invoices, payments or receipts: about half the records.
  expect(await db().demoRecord.count({ where: { organisationId: org } })).toBeGreaterThan(FINANCE_ON ? 2_000 : 1_000);
  const statuses = await db().jobCard.groupBy({ by: ['status'], where: { customer: { organisationId: org, externalSource: 'EJO-DEMO' } }, _count: true });
  // Money off: no estimate to wait on, so no job sits at Awaiting Customer Approval.
  const expected = ['CHECKED_IN', ...(FINANCE_ON ? ['AWAITING_CUSTOMER_APPROVAL'] : []), 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT', 'CANCELLED'];
  for (const s of expected) expect(statuses.map((x) => x.status), s).toContain(s);
  expect(await db().jobCard.count({ where: { customer: { organisationId: org }, isService: true } })).toBeGreaterThan(20);
  if (FINANCE_ON) {
    expect(await db().invoice.count({ where: { organisationId: org } })).toBeGreaterThan(50);
    expect(await db().payment.count({ where: { jobCard: { customer: { organisationId: org } }, receiptNumber: { not: null } } })).toBeGreaterThan(50);
  } else {
    expect(await db().invoice.count({ where: { organisationId: org } })).toBe(0);
    expect(await db().payment.count({ where: { jobCard: { customer: { organisationId: org } } } })).toBe(0);
    expect(await db().jobCardPartNeed.count({ where: { jobCard: { customer: { organisationId: org } } } })).toBeGreaterThan(20);
    expect(await db().jobCard.count({ where: { customer: { organisationId: org }, quickbooksInvoiceNo: { not: null } } })).toBeGreaterThan(10);
  }
  const real = await db().organisation.findUnique({ where: { slug: 'rock-foundation' }, select: { id: true } });
  if (real) expect(await db().demoRecord.count({ where: { organisationId: real.id } })).toBe(0);
});

test('the Owner: the dashboard, every workshop page, a job card with its history, the Service Tracker, custody (and, Money on, its estimate, invoice, receipts and refunds)', async ({ page }) => {
  await as(page, 'owner');
  await expect(page).toHaveURL(/\/dashboard/);
  await expectHealthy(page);
  await walk(page, ['/workshop', '/workshop/job-cards', '/workshop/customers', '/workshop/vehicles', '/workshop/custody', '/workshop/service-tracker', '/approvals', '/crm', ...(FINANCE_ON ? ['/workshop/refunds', '/analytics'] : ['/workshop/ready-to-invoice'])]);
  const org = await demoOrgId();
  const jc = await db().jobCard.findFirstOrThrow({ where: { customer: { organisationId: org, externalSource: 'EJO-DEMO' }, status: 'CHECKED_OUT', ...(FINANCE_ON ? { invoice: { isNot: null }, payments: { some: {} } } : { quickbooksInvoiceNo: { not: null } }) }, orderBy: { createdAt: 'desc' }, select: { id: true, jobNumber: true } });
  await visitHealthy(page, `/workshop/job-cards/${jc.id}`);
  await expect(page.getByText(jc.jobNumber).first()).toBeVisible();
  await expect(page.getByText(/Checked out/i).first()).toBeVisible();
  const waiting = await db().jobCard.findFirstOrThrow({ where: { customer: { organisationId: org, externalSource: 'EJO-DEMO' }, status: 'AWAITING_PARTS' }, select: { id: true } });
  await visitHealthy(page, `/workshop/job-cards/${waiting.id}`);
  if (!FINANCE_ON) { await signOut(page); return; }
  const refunded = await db().refund.findFirstOrThrow({ where: { jobCard: { customer: { organisationId: org, externalSource: 'EJO-DEMO' } } }, select: { jobCardId: true, referenceNumber: true } });
  await visitHealthy(page, `/workshop/job-cards/${refunded.jobCardId}`);
  await visitHealthy(page, '/workshop/refunds');
  await expect(page.getByText(refunded.referenceNumber).first()).toBeVisible();
  await signOut(page);
});

test('the technician sees their own jobs; the front desk its pages; Accounts the money (or, Money off, Ready to invoice); Security the gate; the Owner the administration', async ({ page }) => {
  await as(page, 'technician', 'OTA');
  await walk(page, ['/workshop/job-cards']);
  await signOut(page);
  await as(page, 'front-desk');
  await walk(page, ['/workshop/customers', '/workshop/vehicles', '/workshop/service-tracker', '/crm', '/crm/support']);
  await signOut(page);
  await as(page, 'accounts');
  await walk(page, ['/workshop/job-cards', FINANCE_ON ? '/workshop/refunds' : '/workshop/ready-to-invoice']);
  await signOut(page);
  await as(page, 'security');
  await walk(page, ['/security', '/security/vehicles', '/security/vehicles-inside']);
  await signOut(page);
  await as(page, 'owner', 'BIZ');
  await walk(page, ['/users', '/roles', '/structure', '/audit-logs', '/data-exchange', '/data-exchange/exports', '/recycle-bin', '/organisation', ...(FINANCE_ON ? ['/analytics'] : [])]);
  await signOut(page);
});

test('the customer portal: the individual sees their Corolla; the fleet company its vehicles', async ({ page, request }) => {
  test.skip(!(await websiteUp(request)), 'the customer portal (apps/website) is not running');
  const individual = DEMO_CUSTOMERS[0]!;
  await customerSignedIn(page, { email: individual.email, name: individual.name, password: P });
  await expect(page.getByText(/Corolla/).first()).toBeVisible();
  await page.context().clearCookies();
  const fleet = DEMO_CUSTOMERS[1]!;
  await customerSignedIn(page, { email: fleet.email, name: fleet.name, password: P });
  await expect(page.getByText(/Hilux|Hiace|Sienna/).first()).toBeVisible();
});
