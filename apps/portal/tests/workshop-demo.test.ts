/**
 * The workshop demo plan (lib/workshop/demo/plan.ts): seven invented months
 * of Rock Foundation Automobile's Ota Workshop, the same every run, cut
 * at "now", with every stage present and every rule the portal enforces
 * holding inside it — so the demo never shows a thing EJO itself would
 * refuse. The money story is checked with finance on (the switch can be
 * turned back on); the operations-only story (finance off, this edition)
 * at the end: no amount anywhere, the parts each job needs and the
 * QuickBooks numbers instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { departmentSlugFor } from '../lib/workshop/routing';
import { DEFAULT_WARRANTY } from '../lib/money/warranty';
import { planWorkshopExtras } from '../lib/workshop/demo/extras';
import { OLD_ORGANISATION, PLANT_MAKE } from './leftovers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { billingTotals, depositOf } from '@ejo/utils/billing';
import { DEMO_DEPOSIT_FRACTION, DEMO_READY_TO_INVOICE, DEMO_VAT_RATE, estimateTotals, planWorkshopDemo as planDemo, readyToInvoice, type JobCardStatus } from '../lib/workshop/demo/plan';
import { financeOn } from '../lib/modules';
import { cleanPartNeed, cleanQuickbooksNo } from '../lib/job-card-ops-core';
import { COMPANIES, JOB_LINES, MODELS } from '../lib/workshop/demo/catalogue';
import { DEMO_CUSTOMERS, DEMO_STAFF, isDemoEmail } from '../lib/demo/people';
import { REWORK_FROM_STATUSES } from '../lib/job-card-status-rules';

const NOW = new Date('2026-11-03T09:30:00Z');
/** The money story (finance on): kept so the switch can be turned back on. */
const planWorkshopDemo = (at: Date) => planDemo(at, { finance: true });
const plan = planWorkshopDemo(NOW);
const ROOT = join(__dirname, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const STATUSES: JobCardStatus[] = ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL', 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT', 'CANCELLED'];
const paidOn = (j: (typeof plan.jobCards)[number]) => j.payments.reduce((s, p) => s + p.amount, 0);

test('the same plan every run; nothing dated after now; four months back', () => {
  const again = planWorkshopDemo(NOW);
  assert.equal(JSON.stringify(again.figures), JSON.stringify(plan.figures));
  assert.equal(again.jobCards[40]!.openedAt.toISOString(), plan.jobCards[40]!.openedAt.toISOString());
  // Every date is in the past except the ones that are meant to be ahead: due, expiry, end and expected times.
  const AHEAD = new Set(['until', 'endsAt', 'dueDate', 'validUntil', 'expiresAt', 'expectedAt', 'expectedReturnAt', 'expectedOutAt', 'dueFirstResponseAt', 'dueResolutionAt', 'startsAt']);
  const dates: [string, Date][] = [];
  const walk = (v: unknown, key: string) => { if (v instanceof Date) dates.push([key, v]); else if (Array.isArray(v)) v.forEach((x) => walk(x, key)); else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, k)); };
  walk({ ...plan, figures: undefined }, '');
  for (const [key, d] of dates) if (!AHEAD.has(key)) assert.ok(d <= NOW, `${key} ${d.toISOString()} is after now`);
  assert.ok(NOW.getTime() - plan.from.getTime() >= 115 * 86_400_000 && NOW.getTime() - plan.from.getTime() <= 130 * 86_400_000);
});

test('every Job Card status today, repairs and services, at any hour of any day; the sign-ins have their stories', () => {
  // Monday first thing, a Saturday afternoon and a Wednesday evening: the stages are still all there.
  for (const when of [NOW, new Date('2026-11-09T06:40:00Z'), new Date('2026-11-07T14:00:00Z'), new Date('2026-11-18T19:30:00Z')]) {
    const p = planWorkshopDemo(when);
    for (const st of STATUSES) assert.ok(p.jobCards.some((j) => j.status === st), `${when.toISOString()}: a job card at ${st}`);
    assert.ok(p.jobCards.some((j) => j.service && j.status === 'CHECKED_OUT') && p.jobCards.some((j) => j.service && !j.checkedOutAt), `${when.toISOString()}: services done and open`);
    assert.ok(p.figures.serviceDueSoon! >= 1 && p.figures.serviceOverdue! >= 1, `${when.toISOString()}: the Service Tracker has vehicles due and overdue`);
    assert.ok(p.figures.invoicesOverdue! >= 1, `${when.toISOString()}: a fleet invoice past its due date`);
  }
  const services = plan.jobCards.filter((j) => j.service).length;
  assert.ok(services >= plan.jobCards.length * 0.3 && services <= plan.jobCards.length * 0.7, `a mix of repairs and services: ${services} of ${plan.jobCards.length}`);
  assert.ok(plan.jobCards.some((j) => j.rework) && plan.jobCards.some((j) => j.refund), 'rework and a refund');
  assert.ok(plan.jobCards.some((j) => j.estimate?.declined), 'an estimate the customer declined');
  for (const c of DEMO_CUSTOMERS) {
    const key = c.email.split('@')[0]!;
    assert.ok(plan.customers.some((x) => x.key === key && x.email === c.email), key);
    assert.ok(plan.vehicles.some((v) => v.customerKey === key), `${key} has a vehicle`);
  }
  assert.ok(plan.jobCards.some((j) => j.customerKey === 'customer.individual' && j.status === 'AWAITING_CUSTOMER_APPROVAL' && j.estimate?.link && !j.estimate.link.usedAt), 'the individual’s estimate waiting for approval, its link sent');
  assert.ok(plan.jobCards.some((j) => j.customerKey === 'customer.individual' && j.service && j.invoice && j.payments.length >= 2), 'the individual’s last service: invoice and receipts');
  assert.ok(plan.jobCards.some((j) => j.customerKey === 'customer.fleet' && j.invoice?.dueDate && j.invoice.dueDate < NOW && paidOn(j) < j.estimate!.totals.total), 'the fleet’s invoice past its due date');
  assert.ok(plan.jobCards.some((j) => j.customerKey === 'customer.fleet' && ['CHECKED_IN', 'IN_PROGRESS'].includes(j.status)), 'the fleet’s job cards open today');
  assert.ok(plan.figures.jobCards! >= 40 && plan.figures.jobCards! <= 90 && plan.figures.customers! >= 15, `${plan.figures.jobCards} job cards`);
});

test('the three invented fleets, on credit, with their contacts; fleet makes and models from 2006 to date; individuals with their own cars', () => {
  assert.deepEqual(plan.customers.filter((c) => c.type === 'ORGANIZATION').map((c) => c.name), ['Bolaji Haulage Services', 'Greenfield Agro Logistics', 'Sunrise Staff Bus Company']);
  for (const c of plan.customers.filter((x) => x.type === 'ORGANIZATION')) {
    assert.ok(c.credit && c.credit.days > 0 && c.credit.limit > 0 && c.credit.approvedAt <= NOW, `${c.name} on credit`);
    assert.ok(c.contacts.some((k) => k.role === 'Fleet Owner'), `${c.name} has a Fleet Owner on the account`);
    const fleet = plan.vehicles.filter((v) => v.customerKey === c.key);
    assert.ok(fleet.length >= 3 && fleet.length <= 6, `${c.name}: a handful of vehicles`);
  }
  for (const v of plan.vehicles) assert.ok(v.year >= 2006 && v.year <= 2026, `${v.make} ${v.model} ${v.year}`);
  const fleetModels = new Set(plan.vehicles.filter((v) => plan.customers.find((c) => c.key === v.customerKey)!.type === 'ORGANIZATION').map((v) => `${v.make} ${v.model}`));
  for (const m of ['Toyota Hilux', 'Toyota Hiace', 'Toyota Land Cruiser', 'Ford Ranger', 'Mitsubishi L200']) assert.ok(fleetModels.has(m), m);
  assert.ok(plan.customers.filter((c) => c.type === 'INDIVIDUAL').length >= 8);
  assert.equal(COMPANIES[0]!.key, 'customer.fleet');
  for (const m of MODELS) assert.ok(m.years[0] >= 2006, m.model);
});

test('the workshop’s rules hold in every job card: stages in order with their stamps; the customer’s answer, and an individual’s deposit, before work; VAT fixed at the Owner’s approval; large discounts approved by the Owner; an individual paid in full before closing; a fleet on credit leaves only with its invoice; refunds only after a cancellation', () => {
  const order = ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL', 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT'];
  for (const j of plan.jobCards) {
    const est = j.estimate;
    const customer = plan.customers.find((c) => c.key === j.customerKey)!;
    const org = customer.type === 'ORGANIZATION';
    // A quick car wash (lib/workshop/car-wash.ts): approved and started at check-in, finished, paid and out; no estimate to send, no close request.
    const wash = j.jobType === 'CAR_WASH';
    if (wash) {
      assert.ok(est && est.lines.length === 1 && est.status === 'MANAGER_APPROVED' && est.approval?.at.getTime() === j.openedAt.getTime() && j.workStartedAt?.getTime() === j.openedAt.getTime(), `${j.key}: a quick car wash starts at check-in`);
      assert.ok(!j.close && !j.readyForCollectionAt && !j.guarantee, `${j.key}: a car wash has no close request and no guarantee`);
      if (j.status === 'CHECKED_OUT' && !j.onCredit) assert.ok(Math.abs(paidOn(j) - est.totals.total) < 0.01, `${j.key}: paid at the counter`);
      continue;
    }
    if (est) {
      for (const l of est.lines) { assert.equal(l.amount, l.quantity * l.unitPrice, `${j.key} line amount`); assert.ok(l.unitPrice > 0 && l.discount >= 0 && l.discount <= l.amount); assert.ok(['LABOUR', 'EXTERNAL_PART', 'EXTERNAL_JOB', 'SUNDRY'].includes(l.type), `${j.key}: no Store parts (${l.type})`); }
      assert.deepEqual(est.totals, estimateTotals(est), `${j.key} totals are the one rule`);
      if (est.status !== 'DRAFT') assert.ok(est.submittedAt && est.submittedAt >= est.createdAt);
      if (est.status === 'MANAGER_APPROVED') assert.equal(est.vatRate, DEMO_VAT_RATE, `${j.key}: VAT fixed`); else assert.equal(est.vatRate, null);
      if (est.discountAmount * 100 > est.totals.subtotal * 10 && est.status === 'MANAGER_APPROVED') assert.ok(est.discountApprovedAt, `${j.key}: a discount above 10% approved by the Owner`);
      if (est.customerNotifiedAt) { assert.equal(est.status, 'MANAGER_APPROVED'); assert.ok(est.managerApprovedAt! <= est.customerNotifiedAt && est.approvedAt! <= est.managerApprovedAt!); }
      if (est.approval) { assert.ok(est.customerNotifiedAt && est.approval.at >= est.customerNotifiedAt, `${j.key}: answered after being told`); if (est.approval.via === 'PHONE') assert.ok(est.approval.byStaffKey); if (est.approval.via === 'DEPOSIT') assert.ok(!org); }
      if (est.link) { assert.ok(est.link.expiresAt > est.link.createdAt); assert.ok(!(est.link.usedAt && est.link.revokedAt)); if (est.approval?.via === 'LINK') assert.ok(est.link.usedAt); }
    }
    const paid = paidOn(j);
    if (j.workStartedAt) {
      assert.ok(est?.approval && est.approval.at <= j.workStartedAt, `${j.key} work after the customer’s answer`);
      const deposit = org ? 0 : depositOf(est!.totals.total, DEMO_DEPOSIT_FRACTION);
      if (deposit > 0) assert.ok(j.payments[0] && j.payments[0].at <= j.workStartedAt && j.payments[0].amount >= deposit, `${j.key} deposit before work`);
      else assert.ok(!j.payments.some((p) => p.at <= j.workStartedAt!), `${j.key}: a fleet pays no deposit`);
    }
    if (j.cancellation?.status === 'APPROVED') { assert.ok(['CANCELLED', 'CHECKED_OUT'].includes(j.status) && !j.completedAt, `${j.key} cancelled: ${j.status}`); if (j.status === 'CHECKED_OUT') assert.ok(j.checkedOutAt && j.gateExit); if (j.refund) { assert.ok(j.refund.at >= j.cancellation.decidedAt!); assert.equal(j.refund.amount, paid); } continue; }
    if (order.indexOf(j.status) >= order.indexOf('IN_PROGRESS')) assert.ok(j.workStartedAt, `${j.key} ${j.status} has workStartedAt`);
    if (['COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT'].includes(j.status)) {
      assert.ok(j.completedAt && j.completedAt >= j.workStartedAt!, `${j.key} completedAt`);
      assert.ok(j.invoice && j.invoice.issuedAt.getTime() === j.completedAt.getTime(), `${j.key}: the invoice is issued on completion`);
      assert.equal(Boolean(j.invoice.dueDate), j.onCredit, `${j.key}: a due date only on credit`);
      assert.ok(Math.abs(j.invoice.amountPaidAtIssue - j.payments.filter((p) => p.at <= j.invoice!.issuedAt).reduce((s, p) => s + p.amount, 0)) < 0.01);
    } else assert.equal(j.invoice, null, `${j.key}: no invoice before the work is finished`);
    if (['READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT'].includes(j.status)) assert.ok(j.readyForCollectionAt && j.readyForCollectionAt >= j.completedAt!);
    if (['CLOSED', 'CHECKED_OUT'].includes(j.status)) {
      assert.ok(j.close?.status === 'APPROVED' && j.closedAt && j.closedAt >= j.readyForCollectionAt!, `${j.key} closed through an approved request`);
      const paidAtClose = j.payments.filter((p) => p.at <= j.closedAt!).reduce((s, p) => s + p.amount, 0);
      if (!j.onCredit) assert.ok(Math.abs(paidAtClose - est!.totals.total) < 0.01, `${j.key} paid in full before closing`);
      else assert.ok(paidAtClose <= est!.totals.total + 0.01 && paid <= est!.totals.total + 0.01, `${j.key}: a fleet never pays more than the invoice`);
    }
    if (j.status === 'CHECKED_OUT') assert.ok(j.checkedOutAt && j.collectedByName && j.gateExit && j.gateExit.at >= j.checkedOutAt);
    if (j.status === 'CANCELLED') assert.equal(j.cancellation?.status, 'APPROVED');
    assert.equal(j.refund, null, `${j.key}: a refund only after a cancellation`);
    if (j.cancellation && j.cancellation.status === 'PENDING') assert.ok(!['CANCELLED', 'CHECKED_OUT'].includes(j.status));
    if (j.rework) { assert.ok(j.workStartedAt && j.rework.at > j.workStartedAt); assert.ok(REWORK_FROM_STATUSES.includes('QUALITY_CHECK')); assert.ok(j.audit.some((a) => a.action === 'job_card.rework_requested')); }
    assert.ok(j.audit.length >= 1 && j.audit[0]!.action === 'job_card.created');
    assert.ok(j.technicianKey !== j.supervisorKey);
    const sup = DEMO_STAFF.find((s) => s.email === j.supervisorKey)!; assert.equal(sup.role, 'workshop-supervisor', `${j.key}: supervised by the Service Advisor`);
    const tech = DEMO_STAFF.find((s) => s.email === j.technicianKey)!; assert.equal(tech.role, 'technician', `${j.key}: worked by a technician`);
    if (org) assert.ok(j.onCredit, `${j.key}: the fleet is on credit`);
  }
  assert.deepEqual([...REWORK_FROM_STATUSES], ['QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION']);
  // Every way the customer answers is in the story; and some discounts.
  for (const k of ['approvedByLink', 'approvedInPortal', 'approvedByPhone', 'approvedByDeposit', 'discounts']) assert.ok(plan.figures[k]! >= 3, `${k}: ${plan.figures[k]}`);
});

test('prices in naira at Lagos rates; totals with VAT to the kobo; a vehicle never in the workshop twice at once; mileage only ever goes up', () => {
  for (const [kind, lines] of Object.entries(JOB_LINES)) {
    const t = billingTotals({ lines: lines.map((l) => ({ amount: (l.qty ?? 1) * l.price })), vat: { vatEnabled: true, vatRate: DEMO_VAT_RATE } });
    assert.ok(t.total >= 40_000 && t.total <= 1_000_000, `${kind}: ₦${t.total}`);
    assert.equal(t.vatAmount, Math.round(t.subtotal * DEMO_VAT_RATE) / 100, `${kind}: VAT`);
  }
  for (const v of plan.vehicles) {
    const jobs = plan.jobCards.filter((j) => j.vehicleKey === v.key).sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime());
    for (let i = 1; i < jobs.length; i += 1) {
      const prev = jobs[i - 1]!;
      const left = prev.checkedOutAt ?? prev.cancellation?.decidedAt ?? null;
      assert.ok(left && left <= jobs[i]!.openedAt, `${v.plate}: ${prev.key} still in when ${jobs[i]!.key} opened`);
      assert.ok(jobs[i]!.mileage >= prev.mileage, `${v.plate}: mileage goes up`);
    }
    assert.ok(v.mileage >= Math.max(0, ...jobs.map((j) => j.mileage)));
  }
});

test('the Service Tracker: services anchor the count, reminders only for vehicles due or overdue, sent after the last service', () => {
  for (const rm of plan.reminders) {
    const last = plan.jobCards.filter((j) => j.vehicleKey === rm.vehicleKey && j.service && j.checkedOutAt).sort((a, b) => b.checkedOutAt!.getTime() - a.checkedOutAt!.getTime())[0]!;
    assert.ok(last && rm.sentAt >= last.checkedOutAt!, `${rm.vehicleKey} reminder after the last service`);
    assert.equal(rm.dueOdometer, last.mileage + 5000);
    const daysLeft = (rm.dueDate.getTime() - NOW.getTime()) / 86_400_000;
    const v = plan.vehicles.find((x) => x.key === rm.vehicleKey)!;
    assert.ok(daysLeft <= 30 || rm.dueOdometer - v.mileage <= 1000, `${rm.vehicleKey} is due`);
  }
  assert.ok(plan.reminders.length >= 1);
});

test('support and Data Exchange: open complaints, the spreadsheet imports and exports, broadcasts', () => {
  assert.ok(plan.tickets.filter((t) => t.tags.includes('complaint') && t.status === 'OPEN').length >= 1);
  for (const t of plan.tickets) { if (t.firstResponseAt) assert.ok(t.firstResponseAt >= t.createdAt); if (t.customerKey) assert.ok(plan.customers.some((c) => c.key === t.customerKey), `${t.key} customer`); }
  assert.deepEqual(plan.imports.map((i) => i.entity).sort(), ['customers', 'invoices', 'jobs', 'staff', 'vehicles']);
  assert.ok(plan.imports.some((i) => /quickbooks/i.test(i.fileName)) && plan.imports.every((i) => i.created + i.rejected <= i.rows));
  assert.ok(!plan.imports.some((i) => /zoho|sap/i.test(i.fileName)), 'the old systems are QuickBooks and spreadsheets');
  assert.ok(plan.exports.some((e) => e.kind === 'invoices'));
  assert.ok(plan.broadcasts.length >= 5 && plan.broadcasts.every((b) => b.endsAt > b.startsAt));
});

test('nothing real: every phone on the 0800 000 range, every email on a reserved domain, people by role name only, plates and VINs unique, every person a demo sign-in', () => {
  const reserved = (e: string) => isDemoEmail(e) || /@([a-z0-9-]+\.)*example\.com$/.test(e);
  for (const c of plan.customers) {
    assert.match(c.phone, /^0800 000 \d{4}$/);
    if (c.email) assert.ok(reserved(c.email), c.email);
    for (const k of c.contacts) { assert.match(k.phone, /^0800 000 \d{4}$/); assert.ok(reserved(k.email), k.email); }
  }
  assert.equal(new Set(plan.vehicles.map((v) => v.plate)).size, plan.vehicles.length);
  assert.equal(new Set(plan.vehicles.map((v) => v.vin)).size, plan.vehicles.length);
  for (const v of plan.vehicles) { assert.ok(v.vin.length === 17 && !/[IOQ]/.test(v.vin), v.vin); assert.match(v.plate, /^[A-Z]{3} \d{3} [A-Z]{2}$/); }
  const people = new Set(DEMO_STAFF.map((s) => s.email));
  const keys = [...plan.jobCards.flatMap((j) => [j.technicianKey, j.supervisorKey, ...j.payments.map((p) => p.byKey), ...j.audit.map((a) => a.byKey).filter((k): k is string => Boolean(k))])];
  for (const k of keys) assert.ok(people.has(k), `${k} is a demo person`);
  const text = JSON.stringify(plan);
  assert.doesNotMatch(text, OLD_ORGANISATION);
  assert.doesNotMatch(text, PLANT_MAKE);
  for (const gone of ['Isuzu', 'warranty', 'Leadway']) assert.ok(!text.includes(gone), `nothing of ${gone}`);
});

test('the loader removes exactly what it made, in an order the foreign keys allow, and the trail under the recorded maintenance switch; only a demo organisation, never the real one; the reset loads people, then the workshop; demo_records is declared', () => {
  const src = read('apps/portal/lib/workshop/demo/load.ts');
  assert.match(src, /prisma\.demoRecord\.findMany\(\{ where: \{ organisationId \}/);
  assert.match(src, /SET LOCAL ejo\.audit_maintenance = 'on'/);
  assert.ok(src.indexOf("'Invoice'") < src.indexOf("'JobCard'") && src.indexOf("'EstimateApprovalLink'") < src.indexOf("'Estimate'") && src.indexOf("'Payment'") < src.indexOf("'JobCard'") && src.indexOf("'JobCard'") < src.indexOf("'Customer'") && src.indexOf("'CustomerVehicle'") < src.indexOf("'Customer',"));
  assert.match(src, /if \(!org\.isDemo\) throw/);
  assert.match(src, /if \(org\.slug === REAL_ORG_SLUG\) throw/);
  const reset = read('apps/portal/scripts/demo-reset.ts');
  assert.ok(reset.indexOf('loadDemoPeople(') < reset.indexOf('loadWorkshopDemo('));
  assert.match(read('apps/portal/lib/governance/data-inventory.ts'), /DemoRecord: \{ tenancy: 'ORGANISATION'/);
  assert.match(read('packages/database/prisma/schema.prisma'), /model DemoRecord \{[\s\S]*?@@map\("demo_records"\)/);
});

test('job types: every kind of visit, each filed under the department that does the work; the guarantee at checkout; one comeback under it', () => {
  for (const t of ['SERVICE', 'SERVICE_AND_REPAIR', 'REPAIR', 'DIAGNOSTICS', 'SPRAYING', 'CAR_WASH']) assert.ok(plan.jobCards.some((j) => j.jobType === t), `a ${t} job`);
  for (const j of plan.jobCards) {
    assert.equal(j.dept, departmentSlugFor(j.jobType), `${j.key}: ${j.jobType} filed under ${j.dept}`);
    assert.equal(j.service, j.jobType === 'SERVICE' || j.jobType === 'SERVICE_AND_REPAIR', `${j.key}: a service is a service job type`);
    if (j.jobType === 'SPRAYING') assert.ok(j.spray && j.spray.colour && j.spray.code && j.spray.panels.length > 0, `${j.key}: colour, code and panels`);
    else assert.equal(j.spray, null);
    if (j.jobType === 'CAR_WASH') assert.ok(j.wash, `${j.key}: the package`); else assert.equal(j.wash, null);
    assert.ok(j.fuelLevel >= 0 && j.fuelLevel <= 8);
    if (j.status === 'CHECKED_OUT' && j.completedAt) {
      const term = DEFAULT_WARRANTY[j.jobType];
      assert.equal(Boolean(j.guarantee), Boolean(term.days || term.km), `${j.key}: the ${j.jobType} guarantee is fixed at checkout`);
      if (j.guarantee && term.days) assert.equal(j.guarantee.until!.getTime(), j.checkedOutAt!.getTime() + term.days * 86_400_000);
    } else assert.equal(j.guarantee, null, `${j.key}: no guarantee before checkout`);
  }
  const comebacks = plan.jobCards.filter((j) => j.comebackOfKey);
  assert.equal(comebacks.length, 1, 'one comeback');
  const cb = comebacks[0]!;
  const original = plan.jobCards.find((j) => j.key === cb.comebackOfKey)!;
  assert.equal(original.vehicleKey, cb.vehicleKey);
  assert.ok(original.guarantee?.until && original.guarantee.until > cb.openedAt, 'back while its guarantee still runs');
  assert.ok(cb.estimate && cb.estimate.lines.every((l) => l.billTo === 'WARRANTY') && cb.estimate.totals.total === 0, 'covered by the guarantee: nothing charged to the customer');
});

test('the parts store and customer care in the demo: 80 parts priced above cost, stock never below nothing, counter sales with VAT to the kobo, a stock count the counter cannot approve, credit notes within the invoice, bookings, ratings and callbacks', () => {
  const staff = { owner: 'owner@x', frontdesk: 'fd@x', store: 'store@x', accounts: 'acc@x' };
  const x = planWorkshopExtras(plan, staff);
  assert.equal(JSON.stringify(planWorkshopExtras(plan, staff).figures), JSON.stringify(x.figures), 'the same every run');
  assert.ok(x.parts.length >= 75 && x.parts.length <= 85, `${x.parts.length} parts`);
  assert.equal(new Set(x.parts.map((p) => p.partNumber)).size, x.parts.length, 'part numbers unique');
  for (const p of x.parts) { assert.ok(p.sellingPrice > p.cost, `${p.partNumber} sells above cost`); assert.ok(x.onHand[p.key]! >= 0, `${p.partNumber} never below nothing`); }
  assert.ok(x.receipts[0]!.opening && x.receipts[0]!.receivedAt < plan.from, 'the opening balance at the cut-over');
  assert.ok(x.counterSales.length >= 5);
  for (const c of x.counterSales) {
    assert.ok(c.soldAt <= NOW);
    assert.equal(c.subtotal, Math.round(c.lines.reduce((s, l) => s + l.amount, 0) * 100) / 100);
    assert.equal(c.vatAmount, Math.round(c.subtotal * DEMO_VAT_RATE) / 100);
    assert.equal(c.total, Math.round((c.subtotal + c.vatAmount) * 100) / 100);
    if (c.method === 'POS') assert.ok(c.paymentReference);
  }
  const waiting = x.stockCounts.find((s) => s.status === 'PENDING_APPROVAL');
  assert.ok(waiting && waiting.lines.some((l) => l.counted !== l.system) && waiting.lines.every((l) => l.counted === l.system || l.reason), 'a count with a difference, each with its reason');
  assert.ok(x.stockCounts.every((s) => s.decidedByKey !== s.countedByKey || !s.decidedByKey), 'never approved by the person who counted');
  for (const n of x.creditNotes) {
    const j = plan.jobCards.find((k) => k.key === n.jobCardKey)!;
    assert.ok(j.invoice && n.amount > 0 && n.amount <= j.estimate!.totals.total, `${n.key} within the invoice`);
    assert.equal(n.vatAmount, Math.round((n.amount * DEMO_VAT_RATE) / (100 + DEMO_VAT_RATE) * 100) / 100);
  }
  assert.ok(x.creditNotes.some((n) => n.status === 'APPROVED') && x.creditNotes.some((n) => n.status === 'PENDING'));
  assert.ok(x.appointments.some((a) => a.status === 'REQUESTED' && a.source === 'WEBSITE') && x.appointments.some((a) => a.status === 'CONFIRMED'));
  for (const a of x.appointments) assert.match(a.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(x.ratings.some((r) => r.respondedAt) && x.ratings.every((r) => r.sentAt <= NOW && (!r.respondedAt || r.respondedAt <= NOW)));
  assert.ok(x.followUps.some((f) => f.reason === 'AFTER_JOB') && x.followUps.some((f) => f.status === 'OPEN'));
  assert.ok(x.whatsappOptIn.length >= plan.customers.length / 2, 'most customers agreed to WhatsApp');
  assert.ok(Object.keys(x.complaints).length >= 1, 'complaints among the support tickets');
  const text = JSON.stringify(x);
  for (const gone of ['Isuzu', 'warranty', 'Leadway']) assert.ok(!text.includes(gone), `nothing of ${gone}`);
});

// ── The operations-only edition (finance off): no money, the parts lists and the QuickBooks numbers ──
const ops = planDemo(NOW, { finance: false });
const FINISHED = ['COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT'];

test('the plan follows the edition switch: finance off in this edition, so the default plan is the operations-only one', () => {
  assert.equal(planDemo(NOW).finance, financeOn());
  assert.equal(ops.finance, false);
  assert.equal(JSON.stringify(planDemo(NOW, { finance: false }).figures), JSON.stringify(ops.figures), 'the same every run');
});

test('operations only: no estimate, invoice, payment, refund, credit terms or amount anywhere; the figures carry no money', () => {
  for (const when of [NOW, new Date('2026-11-09T06:40:00Z'), new Date('2026-11-07T14:00:00Z'), new Date('2026-11-18T19:30:00Z'), new Date('2026-12-03T09:30:00Z')]) {
    const p = planDemo(when, { finance: false });
    for (const j of p.jobCards) {
      assert.equal(j.estimate, null, `${j.key}: no estimate`);
      assert.equal(j.invoice, null, `${j.key}: no invoice`);
      assert.deepEqual(j.payments, [], `${j.key}: no payment`);
      assert.equal(j.refund, null, `${j.key}: no refund`);
      assert.ok(!j.audit.some((a) => /^(estimate|invoice|payment|refund)\./.test(a.action)), `${j.key}: no money in the trail`);
      assert.ok(!j.audit.some((a) => a.metadata && ('amount' in a.metadata || 'total' in a.metadata)), `${j.key}: no amount in the trail`);
      assert.notEqual(j.status, 'AWAITING_CUSTOMER_APPROVAL', `${j.key}: nothing waits for an estimate approval`);
    }
    assert.ok(p.customers.every((c) => c.credit === null), 'no credit terms (a limit is an amount)');
    assert.ok(!p.imports.some((i) => i.totals || i.entity === 'invoices') && !p.exports.some((e) => e.kind === 'invoices'), 'no invoices import or export');
    for (const k of ['receipts', 'invoicesOwing', 'invoicesOverdue', 'discounts', 'approvedByLink', 'approvedInPortal', 'approvedByPhone', 'approvedByDeposit']) assert.ok(!(k in p.figures), `no ${k} figure`);
    assert.equal(p.figures.invoices, 0);
  }
  const text = JSON.stringify(ops);
  assert.doesNotMatch(text, /₦|naira/i, 'no amount in any text');
  for (const gone of ['Isuzu', 'warranty', 'Leadway']) assert.ok(!text.includes(gone), `nothing of ${gone}`);
  const x = planWorkshopExtras(ops, { owner: 'owner@x', frontdesk: 'fd@x', store: 'store@x', accounts: 'acc@x' });
  assert.deepEqual([x.parts.length, x.receipts.length, x.counterSales.length, x.stockCounts.length, x.creditNotes.length], [0, 0, 0, 0, 0], 'no parts store, sales or credit notes');
  for (const k of ['parts', 'counterSales', 'stockCounts', 'creditNotes', 'lowStock', 'stockValue']) assert.ok(!(k in x.figures), `no store figure ${k}`);
  assert.ok(x.appointments.length >= 3 && x.ratings.some((r) => r.respondedAt) && x.followUps.length >= 3, 'bookings, ratings and the callback list stay');
});

test('operations only: every other stage today, the work started without an estimate step, cancellations with nothing to refund, car washes with no price', () => {
  for (const when of [NOW, new Date('2026-11-09T06:40:00Z'), new Date('2026-11-07T14:00:00Z'), new Date('2026-11-18T19:30:00Z')]) {
    const p = planDemo(when, { finance: false });
    for (const st of STATUSES.filter((x) => x !== 'AWAITING_CUSTOMER_APPROVAL')) assert.ok(p.jobCards.some((j) => j.status === st), `${when.toISOString()}: a job card at ${st}`);
    assert.ok(p.figures.serviceDueSoon! >= 1 && p.figures.serviceOverdue! >= 1, `${when.toISOString()}: the Service Tracker has vehicles due and overdue`);
    assert.ok(p.jobCards.some((j) => j.comebackOfKey) && p.jobCards.some((j) => j.rework) && p.jobCards.some((j) => j.jobType === 'CAR_WASH'), 'a comeback, rework and car washes');
  }
  const order = ['CHECKED_IN', 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT'];
  for (const j of ops.jobCards) {
    if (j.jobType === 'CAR_WASH') {
      assert.ok(j.workStartedAt?.getTime() === j.openedAt.getTime() && j.approvalStatus === 'APPROVED', `${j.key}: a car wash starts at check-in`);
      assert.ok(!j.close && !j.guarantee && !j.quickbooks?.estimateNo, `${j.key}: no close request, guarantee or estimate`);
      continue;
    }
    if (j.cancellation) { assert.ok(j.status === 'CANCELLED' || j.cancellation.status === 'PENDING', `${j.key}: a cancellation is not collected through checkout (it would show as ready to invoice)`); assert.ok(!j.completedAt); continue; }
    if (order.indexOf(j.status) >= order.indexOf('IN_PROGRESS')) {
      assert.ok(j.workStartedAt && j.technicianAcceptance === 'ACCEPTED' && j.approvalStatus === 'APPROVED', `${j.key}: started by the supervisor or technician once accepted`);
      assert.ok(j.quickbooks?.estimateNo && j.quickbooks.estimateAt! <= j.workStartedAt, `${j.key}: the QuickBooks estimate number before the work`);
    }
    if (FINISHED.includes(j.status)) assert.ok(j.completedAt && j.completedAt >= j.workStartedAt!, `${j.key} completedAt`);
    if (['CLOSED', 'CHECKED_OUT'].includes(j.status)) assert.ok(j.close?.status === 'APPROVED' && j.closedAt && j.closedAt >= j.readyForCollectionAt!, `${j.key}: closed through an approved request, never waiting for payment`);
    if (j.status === 'CHECKED_OUT') assert.ok(j.checkedOutAt && j.gateExit && j.guarantee !== undefined);
  }
  assert.ok(ops.jobCards.some((j) => j.status === 'CANCELLED' && j.cancellation?.status === 'APPROVED' && !j.refund));
  // The stories the sign-ins show: the individual's brake job inspected and waiting for her go-ahead; the fleet's job cards open today.
  assert.ok(ops.jobCards.some((j) => j.customerKey === 'customer.individual' && j.status === 'CHECKED_IN' && j.technicianAcceptance === 'ACCEPTED' && j.partsNeeded.length));
  assert.ok(ops.jobCards.some((j) => j.customerKey === 'customer.fleet' && ['CHECKED_IN', 'IN_PROGRESS'].includes(j.status)));
});

test('operations only: the parts each job needs on most open and recent jobs, by its technician or supervisor, valid as the portal takes them, dated in the timeline', () => {
  const open = ops.jobCards.filter((j) => ['IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION'].includes(j.status) && j.jobType !== 'CAR_WASH');
  assert.ok(open.filter((j) => j.partsNeeded.length).length >= open.length * 0.75, `most open jobs list their parts: ${open.filter((j) => j.partsNeeded.length).length} of ${open.length}`);
  const recent = ops.jobCards.filter((j) => j.checkedOutAt && j.jobType !== 'CAR_WASH' && j.openedAt > new Date(NOW.getTime() - 30 * 86_400_000));
  assert.ok(recent.filter((j) => j.partsNeeded.length).length >= recent.length * 0.6, 'most recent finished jobs too');
  assert.ok(ops.jobCards.filter((j) => j.jobType === 'CAR_WASH').every((j) => !j.partsNeeded.length), 'a car wash needs no parts');
  const keys = new Set<string>();
  for (const j of ops.jobCards) for (const pn of j.partsNeeded) {
    assert.ok([j.technicianKey, j.supervisorKey].includes(pn.byKey), `${j.key}: listed by the job's technician or supervisor`);
    assert.deepEqual(cleanPartNeed({ name: pn.name, quantity: pn.quantity, note: pn.note ?? '' }), { name: pn.name, quantity: pn.quantity, note: pn.note }, `${pn.name}: as the portal would store it`);
    assert.ok(pn.at >= j.openedAt && pn.at <= NOW && (!j.workStartedAt || pn.at <= j.workStartedAt), `${j.key}: listed at the inspection`);
    assert.ok(!keys.has(pn.key)); keys.add(pn.key);
  }
  assert.ok(ops.jobCards.some((j) => j.partsNeeded.some((pn) => pn.note === 'genuine Toyota')) && ops.jobCards.some((j) => j.partsNeeded.some((pn) => /litres/.test(pn.name) && pn.quantity > 1)), 'realistic lines');
  assert.equal(ops.figures.partsNeeded, ops.jobCards.reduce((n, j) => n + j.partsNeeded.length, 0));
});

test('operations only: QuickBooks numbers on finished jobs, plain sequences in the order entered; a handful recently finished still on the Ready to invoice list', () => {
  for (const when of [NOW, new Date('2026-11-09T06:40:00Z'), new Date('2026-11-18T19:30:00Z'), new Date('2026-12-03T09:30:00Z')]) {
    const p = planDemo(when, { finance: false });
    const ready = p.jobCards.filter(readyToInvoice);
    assert.ok(ready.length >= 4 && ready.length <= 6, `${when.toISOString()}: ${ready.length} ready to invoice`);
    assert.ok(ready.every((j) => j.quickbooks?.estimateNo && j.jobType !== 'CAR_WASH'), 'each with its QuickBooks estimate number');
    const finishedLongAgo = p.jobCards.filter((j) => ['CLOSED', 'CHECKED_OUT'].includes(j.status) && j.completedAt && j.jobType !== 'CAR_WASH' && !ready.includes(j));
    assert.ok(finishedLongAgo.length >= 20 && finishedLongAgo.every((j) => j.quickbooks?.estimateNo && j.quickbooks.invoiceNo), 'most closed and checked-out jobs have both numbers');
    assert.equal(p.figures.readyToInvoice, ready.length);
    // Nothing unfinished is invoiced; numbers valid as the portal takes them, unique, and in the order entered.
    for (const j of p.jobCards) {
      if (j.quickbooks?.invoiceNo) assert.ok(FINISHED.includes(j.status) && j.completedAt && j.quickbooks.invoiceAt! >= j.completedAt && j.quickbooks.invoiceAt! <= when, `${j.key}: invoiced after the work`);
      if (j.quickbooks) { assert.ok(j.quickbooks.at <= when); assert.equal(DEMO_STAFF.find((s) => s.email === j.quickbooks!.byKey)?.role, 'accounts'); }
      for (const no of [j.quickbooks?.estimateNo, j.quickbooks?.invoiceNo]) if (no) assert.equal(cleanQuickbooksNo(no), no);
    }
    for (const [field, at, prefix] of [['estimateNo', 'estimateAt', 'EST-'], ['invoiceNo', 'invoiceAt', 'INV-']] as const) {
      const rows = p.jobCards.filter((j) => j.quickbooks?.[field]).sort((a, b) => a.quickbooks![at]!.getTime() - b.quickbooks![at]!.getTime()).map((j) => j.quickbooks![field]!);
      assert.equal(new Set(rows).size, rows.length, `${prefix} numbers unique`);
      rows.forEach((no, i) => assert.equal(no, `${prefix}${Number(rows[0]!.slice(4)) + i}`, `${prefix} in sequence`));
    }
  }
  assert.equal(DEMO_READY_TO_INVOICE, 5);
});
