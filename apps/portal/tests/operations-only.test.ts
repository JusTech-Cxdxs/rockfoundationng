/**
 * The operations-only edition (packages/utils/src/edition.ts): finance and
 * stock kept in QuickBooks Desktop. The pure rules behind it: the switch,
 * the permissions it refuses, the server's money stripper, and the Job Card's
 * two links to QuickBooks (QuickBooks numbers, parts needed).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EDITION, financeInEdition } from '@ejo/utils/edition';
import { financeOn, moduleIsOn } from '../lib/modules';
import { isOffPermission } from '../lib/edition';
import { PERMISSIONS, ROLE_DESCRIPTIONS, type PermissionKey } from '../lib/authz/catalogue';
import { withoutMoney } from '../lib/money-off';
import { cleanPartNeed, cleanQuickbooksNo, quantityText, READY_TO_INVOICE_STATUSES } from '../lib/job-card-ops-core';

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

test('one switch: money and the parts store are off, and the staff portal follows it', () => {
  assert.equal(EDITION.money, false);
  assert.equal(EDITION.inventory, false);
  assert.equal(financeInEdition(), false);
  assert.equal(financeOn(), false);
  assert.equal(moduleIsOn('money'), false);
  assert.equal(moduleIsOn('inventory'), false);
  // The operations stay on.
  for (const k of ['workshop.job_card.view', 'workshop.job_card.create', 'workshop.parts_needed.edit', 'workshop.quickbooks_ref.manage', 'crm.view', 'security.gate.operate'] as PermissionKey[]) assert.ok(!isOffPermission(k), k);
});

test('every money and stock permission is refused while off, the Owner included', () => {
  const keys = Object.keys(PERMISSIONS) as PermissionKey[];
  for (const k of keys.filter((k) => k.startsWith('money.') || k.startsWith('store.'))) assert.ok(isOffPermission(k), k);
  for (const k of ['workshop.estimate.edit', 'workshop.estimate.approve', 'workshop.estimate.final_approve', 'workshop.payment.record', 'workshop.refund.record', 'analytics.business.view', 'analytics.inventory.view', 'workshop.warranty.claims', 'sourcing.request'] as PermissionKey[]) {
    assert.ok(isOffPermission(k), k);
  }
  // The server's guards refuse them for everyone (lib/authz/server.ts decide()).
  const server = read('lib/authz/server.ts');
  assert.match(server, /return isOffPermission\(key\) \? OFF_IN_EDITION : catalogueDecide\(p, key, record\);/);
  assert.match(server, /export async function guardModule\(module: 'money' \| 'inventory', where: string\)/);
});

test('the role descriptions on the Roles and Permissions pages speak of QuickBooks, not of money in EJO', () => {
  assert.match(ROLE_DESCRIPTIONS.accounts!, /QuickBooks estimate and invoice numbers/);
  assert.match(ROLE_DESCRIPTIONS.accounts!, /Ready to invoice/);
  for (const [role, text] of Object.entries(ROLE_DESCRIPTIONS)) {
    assert.doesNotMatch(text, /records payments|payments and receipts|cost prices|statements and ageing|counter sales/i, role);
  }
});

test('withoutMoney blanks every money field and leaves the rest', () => {
  const out = withoutMoney({
    fullName: 'Ada', visits: 4, lifetimeSpend: 512_000, outstanding: 40_000,
    payments: [{ amount: 10 }], months: [{ month: '2026-11', total: 5 }],
    jobs: [{ jobNumber: 'JC-1', total: 90_000, status: 'CLOSED', when: new Date('2026-12-01T09:00:00Z') }],
    account: { creditLimit: 1_000_000, terms: 30, balance: 7 },
  }, false);
  assert.equal(out.fullName, 'Ada');
  assert.equal(out.visits, 4);
  assert.equal(out.lifetimeSpend, 0);
  assert.equal(out.outstanding, 0);
  assert.deepEqual(out.payments, []);
  assert.deepEqual(out.months, []);
  assert.equal(out.jobs[0]!.jobNumber, 'JC-1');
  assert.equal(out.jobs[0]!.total, 0);
  assert.equal(out.jobs[0]!.status, 'CLOSED');
  assert.ok(out.jobs[0]!.when instanceof Date);
  assert.equal(out.account.creditLimit, 0);
  assert.equal(out.account.balance, 0);
  // Unchanged with money on.
  const same = { total: 5 };
  assert.equal(withoutMoney(same, true), same);
});

test('a QuickBooks number: trimmed, up to 40 characters, letters, digits and - / . #; blank clears it', () => {
  assert.equal(cleanQuickbooksNo('  INV-2001 '), 'INV-2001');
  assert.equal(cleanQuickbooksNo('EST 1001/A'), 'EST 1001/A');
  assert.throws(() => cleanQuickbooksNo('#77.2'), /letters, digits/, 'starts with a letter or digit');
  assert.equal(cleanQuickbooksNo('77#2'), '77#2');
  assert.equal(cleanQuickbooksNo(''), null);
  assert.equal(cleanQuickbooksNo(null), null);
  assert.throws(() => cleanQuickbooksNo('x'.repeat(41)), /at most 40/);
  assert.throws(() => cleanQuickbooksNo('INV<script>'), /letters, digits/);
  assert.throws(() => cleanQuickbooksNo('₦5,000'), /letters, digits/);
});

test('a part-needed line: a name, a quantity above 0 and an optional note; never a price', () => {
  assert.deepEqual(cleanPartNeed({ name: '  Front  brake pads ', quantity: '2', note: ' genuine ' }), { name: 'Front brake pads', quantity: 2, note: 'genuine' });
  assert.deepEqual(cleanPartNeed({ name: 'Engine oil 5W-30 (litres)', quantity: '4.5' }), { name: 'Engine oil 5W-30 (litres)', quantity: 4.5, note: null });
  assert.equal(cleanPartNeed({ name: 'Bulb', quantity: '' }).quantity, 1);
  assert.equal(cleanPartNeed({ name: 'Bolt', quantity: '1.239' }).quantity, 1.24);
  assert.throws(() => cleanPartNeed({ name: 'x', quantity: 1 }), /at least 2/);
  assert.throws(() => cleanPartNeed({ name: 'Pads', quantity: 0 }), /more than 0/);
  assert.throws(() => cleanPartNeed({ name: 'Pads', quantity: 10_000 }), /at most 9,999/);
  assert.throws(() => cleanPartNeed({ name: 'Pads', quantity: 1, note: 'n'.repeat(301) }), /at most 300/);
  assert.equal(quantityText(2), '2');
  assert.equal(quantityText('1.50'), '1.5');
  // The model has no price column.
  const schema = read('../../packages/database/prisma/schema.prisma');
  const model = schema.slice(schema.indexOf('model JobCardPartNeed {'), schema.indexOf('}', schema.indexOf('model JobCardPartNeed {')));
  assert.doesNotMatch(model, /price|cost|amount/i);
});

test('Ready to invoice: finished work with no QuickBooks invoice number, never an amount; only Accounts and the Owner', () => {
  assert.deepEqual([...READY_TO_INVOICE_STATUSES], ['COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT']);
  const src = read('lib/actions/job-card-ops.ts');
  assert.match(src, /await authorize\('workshop\.quickbooks_ref\.manage'/);
  assert.match(src, /completedAt: \{ not: null \}, OR: \[\{ quickbooksInvoiceNo: null \}, \{ quickbooksInvoiceNo: '' \}\]/);
  const select = src.slice(src.indexOf('select: {', src.indexOf('listReadyToInvoice')), src.indexOf('});', src.indexOf('listReadyToInvoice')));
  assert.doesNotMatch(select, /total|amount|estimate:|invoice:|payments/);
  // Each change is checked on the Job Card's own branch and audited.
  assert.match(src, /authorizeOnJobCard\('workshop\.quickbooks_ref\.manage', jobCardId/);
  assert.match(src, /authorizeOnJobCard\('workshop\.parts_needed\.edit', jobCardId/);
  for (const a of ['job_card.quickbooks_numbers_set', 'job_card.part_needed_added', 'job_card.part_needed_removed']) assert.ok(src.includes(a), a);
  assert.match(read('app/(app)/workshop/ready-to-invoice/page.tsx'), /guardPage\('workshop\.quickbooks_ref\.manage'/);
});

test('the money read actions hand back nothing while Money is off', () => {
  const checks: [string, RegExp][] = [
    ['lib/actions/workshop.ts', /getJobCardEstimate[\s\S]{0,300}if \(!financeOn\(\)\) return null;/],
    ['lib/actions/workshop.ts', /getJobCardPayments[\s\S]{0,300}if \(!financeOn\(\)\) return \[\];/],
    ['lib/actions/refunds.ts', /listRefunds[\s\S]{0,300}if \(!financeOn\(\)\) return \[\];/],
    ['lib/actions/estimate-billing.ts', /getJobCardBilling[\s\S]{0,300}if \(!financeOn\(\)\) return null;/],
    ['lib/actions/invoices.ts', /getJobCardInvoice[\s\S]{0,300}if \(!financeOn\(\)\) return null;/],
    ['lib/actions/credit-notes.ts', /getInvoiceCreditNotes[\s\S]{0,300}if \(!financeOn\(\)\) return null;/],
    ['lib/actions/outside-purchases.ts', /listOutsideCosts[\s\S]{0,300}if \(!financeOn\(\)\) return null;/],
  ];
  for (const [file, re] of checks) assert.match(read(file), re, file);
  // The Job Card page asks for its sourcing needs: an empty answer, never a refusal that breaks the page.
  assert.match(read('lib/actions/sourcing.ts'), /getJobCardSourcingNeeds[\s\S]{0,400}if \(!moduleIsOn\('inventory'\)\) \{\s*return \{ isEligibleToSource: false/);
  // A pasted parts-store link opens Access denied (not "Page not found").
  for (const f of ['app/(app)/inventory/layout.tsx', 'app/(app)/workshop/parts-requests/layout.tsx', 'app/(app)/workshop/job-cards/[id]/request-parts/layout.tsx', 'app/print/parts-requests/layout.tsx']) {
    assert.match(read(f), /await guardModule\('inventory', /, f);
  }
});

test('money and stock server actions whose own checks are not edition-aware refuse first (requireModuleOn)', () => {
  const guarded: Record<string, string[]> = {
    'lib/actions/invoices.ts': ['issueInvoice', 'emailInvoice', 'getInvoice', 'getReceipt'],
    'lib/actions/refunds.ts': ['getRefundPosition', 'getRefund', 'listAllRefunds'],
    'lib/actions/customer-approval.ts': ['recordCustomerApprovalByPhone', 'sendEstimateApprovalLink', 'prepareEstimateWhatsApp', 'sendEstimateOnWhatsAppNow'],
    'lib/actions/whatsapp.ts': ['makeWhatsAppMessage', 'sendWhatsAppNow'],
    'lib/actions/quickbooks.ts': ['getQuickBooksPage', 'createQuickBooksExportForm', 'readQuickBooksExportFile', 'saveQuickBooksSettingsForm', 'sendToQuickBooksOnlineForm'],
    'lib/actions/money-settings.ts': ['saveEstimateApprovalForm', 'saveCarWashPricesForm'],
    'lib/actions/organisation.ts': ['updateBillingSettings'],
    'lib/actions/documents.ts': ['getDocumentBranches', 'findDocuments'],
    'lib/actions/counter-sales.ts': ['listCounterSales', 'getCounterSale'],
    'lib/actions/store.ts': ['getPart', 'listGoodsReceipts', 'getGoodsReceipt', 'listPricingAlerts', 'getLastKnownUnitCostForPart'],
  };
  for (const [file, fns] of Object.entries(guarded)) {
    const src = read(file);
    for (const fn of fns) {
      const at = src.indexOf(`export async function ${fn}(`);
      assert.ok(at >= 0, `${file}: ${fn}`);
      assert.match(src.slice(at, at + 700), new RegExp(`await requireModuleOn\\('(money|inventory)', '${fn}'\\)`), `${file}: ${fn} refuses first`);
    }
  }
  // The integrity checks about money are neither run nor shown.
  assert.match(read('lib/integrity/scan.ts'), /if \(!finance && isMoneyFinding\(f\)\) continue;/);
  assert.match(read('lib/actions/integrity.ts'), /financeOn\(\) \? \{\} : \{ NOT: \[\{ rule: \{ in: \[\.\.\.MONEY_RULES\] \} \}/);
});

test('imports: no amount column is offered, read or loaded while Money is off', async () => {
  const { ENTITIES } = await import('../lib/data-exchange/fields');
  for (const k of ['openJobs', 'jobs'] as const) {
    const keys = ENTITIES[k].fields.map((f) => f.key);
    for (const money of ['labourAmount', 'partsAmount', 'totalAmount', 'estimateTotal', 'paidAmount', 'partsIssued', 'paymentMethod', 'paidOn']) assert.ok(!keys.includes(money), `${k}: ${money}`);
    assert.ok(keys.includes('jobNumber'), k);
    for (const f of ENTITIES[k].fields) assert.doesNotMatch(`${f.label} ${f.help}`, /₦/, `${k}: ${f.key}`);
    assert.ok(!ENTITIES[k].financeSignOff, k);
  }
  assert.doesNotMatch(ENTITIES.openJobs.description, /deposit|opening payment/i);
  // And the load itself never writes an estimate or a payment while Money is off.
  const load = read('lib/data-exchange/open-jobs-server.ts');
  assert.match(load, /if \(money && \(v\.estimateTotal !== null \|\| v\.partsIssued\.length\)\)/);
  assert.match(load, /if \(money && v\.paidAmount !== null && v\.paidAmount > 0\)/);
});

test('the money stripper: amounts written as text go too, and a customer summary keeps its visits', () => {
  const out = withoutMoney({
    money: { visits: 7, finishedJobs: 5, averageTurnaroundDays: 2, netPaid: 900_000, averageJob: 180_000, fromBefore: 40_000, lastVisit: null },
    estimate: { customerTotal: 163_500, notChargedToCustomer: 0, lines: [{ description: 'Brake pads', amount: '₦45,000.00' }] },
    note: 'Paid ₦50,000 by transfer on 02/12/2026',
    plate: 'KJA 901 XY',
  }, false);
  assert.equal(out.money.visits, 7);
  assert.equal(out.money.finishedJobs, 5);
  assert.equal(out.money.averageTurnaroundDays, 2);
  assert.equal(out.money.netPaid, 0);
  assert.equal(out.money.averageJob, 0);
  assert.equal(out.money.fromBefore, 0);
  assert.equal(out.estimate.customerTotal, 0);
  assert.equal(out.estimate.lines[0]!.amount, '');
  assert.equal(out.estimate.lines[0]!.description, 'Brake pads');
  assert.equal(out.note, 'Paid — by transfer on 02/12/2026');
  assert.equal(out.plate, 'KJA 901 XY');
});

test('the gate, the customer page, the audit trail and the estimate email carry no amount while Money is off', () => {
  assert.match(read('lib/actions/security.ts'), /total: money \? jobCardTotals\(j\.estimate, billingOf\(j\)\)\.total : 0, paid: money \? netPaid\(j\.payments, j\.refunds\) : 0/);
  const crm = read('app/(app)/crm/customers/[id]/page.tsx');
  assert.match(crm, /\{FINANCE_ON \? <Kpi icon="receipt" label="Average job"/);
  assert.match(crm, /\{FINANCE_ON \? \(\s*<Section icon="chart" title="Spend over the last 12 months"/);
  assert.match(read('app/(app)/workshop/job-cards/[id]/page.tsx'), /detail: FINANCE_ON \? formatAuditDetail\(entry\) : \(formatAuditDetail\(entry\)\?\.replace\(/);
  const ws = read('lib/actions/workshop.ts');
  const at = ws.indexOf('export async function notifyCustomerOfApprovedEstimate(');
  assert.match(ws.slice(at, at + 300), /await requireModuleOn\('money', 'notifyCustomerOfApprovedEstimate'\)/);
});

test('a technician is never told the QuickBooks numbers were set; Accounts and managers are', () => {
  assert.match(read('lib/notification-rules.ts'), /export const TECHNICIAN_HIDDEN_ACTIONS = \['job_card\.quickbooks_numbers_set'\] as const;/);
  const src = read('lib/actions/notifications.ts');
  assert.match(src, /if \(m\.isMaster \|\| !m\.roleSlugs\.includes\('technician'\)\) return \[\];/);
  assert.match(src, /allows\('workshop\.quickbooks_ref\.manage'\)/);
  assert.match(src, /action: \{ notIn: \[\.\.\.HIDDEN_ACTIONS_IN_EDITION, \.\.\.hiddenForMe\] \}/);
});
