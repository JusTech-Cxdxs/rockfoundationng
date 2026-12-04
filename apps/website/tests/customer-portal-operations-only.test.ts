/**
 * The operations-only edition of the customer portal (finance off in
 * @ejo/utils/edition): customers follow their vehicles, jobs, bookings and
 * notices; nothing about estimates, invoices, payments, balances or any
 * amount is shown, answered or reachable. The money code stays in place, so
 * switching finance back on brings it all back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EDITION, financeInEdition } from '@ejo/utils/edition';
import { JOB_CARD_STATUS, JOB_CARD_STEPS, jobCardStatus, jobCardStepFor, jobCardSteps } from '../lib/customer-portal/status';
import { mentionsAmount } from '../lib/customer-portal/format';
import { nextStepFor } from '../lib/enyo/rules';
import { financeOffAnswer, type QuickInfo } from '../lib/enyo/quick-core';

const ROOT = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const MONEY_WORDS = /estimate|approv|balance|deposit|pay|refund|settle|₦|naira|invoice/i;

test('this edition is operations only: finance is off', () => {
  assert.equal(EDITION.money, false);
  assert.equal(financeInEdition(), false);
});

test('statuses and the progress steps say nothing about estimates, approval, balances or refunds while finance is off', () => {
  for (const s of Object.keys(JOB_CARD_STATUS)) {
    const info = jobCardStatus(s, false);
    assert.doesNotMatch(`${info.label} ${info.explain}`, MONEY_WORDS, s);
  }
  assert.deepEqual([...jobCardSteps(false)], ['Checked in', 'Inspection', 'Work in progress', 'Ready for collection', 'Collected']);
  assert.equal(jobCardStepFor('CHECKED_IN', false), 1, 'checked in: done; inspection: now');
  assert.equal(jobCardStepFor('AWAITING_CUSTOMER_APPROVAL', false), 1);
  assert.equal(jobCardStepFor('IN_PROGRESS', false), 2);
  assert.equal(jobCardStepFor('AWAITING_PARTS', false), 2);
  assert.equal(jobCardStepFor('QUALITY_CHECK', false), 2);
  assert.equal(jobCardStepFor('READY_FOR_COLLECTION', false), 3);
  assert.equal(jobCardStepFor('CLOSED', false), 3);
  assert.equal(jobCardStepFor('CHECKED_OUT', false), jobCardSteps(false).length, 'collected: every step done');
  assert.equal(jobCardStepFor('CANCELLED', false), -1);
  // Finance on: the words and steps as before.
  assert.match(jobCardStatus('AWAITING_CUSTOMER_APPROVAL', true).explain, /Approve it/);
  assert.deepEqual([...jobCardSteps(true)], [...JOB_CARD_STEPS]);
});

test('the assistant’s next step never mentions an estimate, a balance or a refund while finance is off', () => {
  const base = { awaitingApproval: false, waitingForCollection: false, balance: null, estimateReady: false };
  for (const status of Object.keys(JOB_CARD_STATUS)) {
    assert.doesNotMatch(nextStepFor({ ...base, status, waitingForCollection: status === 'READY_FOR_COLLECTION' }, false), MONEY_WORDS, status);
  }
  // Even if a caller passed money in, it is not used.
  assert.doesNotMatch(nextStepFor({ status: 'READY_FOR_COLLECTION', awaitingApproval: true, waitingForCollection: true, balance: 5000, estimateReady: true }, false), MONEY_WORDS);
});

test('a plain question about money is answered from the records: the workshop sends the estimate and invoice directly', () => {
  const info: QuickInfo = { organisation: 'Rock Foundation Automobile', assistantName: 'Enyo', headOffice: { address: 'Ota', phones: ['+234 803 304 9194'], email: null } };
  for (const q of ['How much is my bill?', 'What do I still owe?', 'How do I pay?', 'Can I see my estimate?', 'send me the invoice', 'What is the price of a service?']) {
    const a = financeOffAnswer(q, info);
    assert.ok(a, q);
    assert.match(a!, /sends your estimate and your invoice to you directly/);
    assert.doesNotMatch(a!, /₦|\d{1,3},\d{3}/, 'no amount');
  }
  // Questions about progress go to the model, which can look the job up.
  for (const q of ['Is my car ready?', 'What is the status of JC-2026-000412?', 'Hello', 'How much longer will it take?']) {
    assert.equal(financeOffAnswer(q, info), null, q);
  }
});

test('announcements that quote an amount are recognised (they are left out of the feed while finance is off)', () => {
  for (const t of ['Service promo ₦15,000', 'Oil change for NGN 12000', 'Now N25,000 only', 'Only 5,000 naira']) assert.ok(mentionsAmount(t), t);
  for (const t of ['We are closed on Monday', 'New branch in Ota', 'Bring your car before 15 December', 'No 2 Heal The World Avenue']) assert.equal(mentionsAmount(t), false, t);
});

test('the money pages are not reachable, and their links are gone', () => {
  const payments = read('app/customer-portal/dashboard/payments/page.tsx');
  assert.match(payments, /if \(!financeInEdition\(\)\) redirect\('\/customer-portal\/dashboard'\);/);
  const invoice = read('app/customer-portal/dashboard/services/jc/[id]/invoice/page.tsx');
  const guard = invoice.indexOf('if (!financeInEdition()) notFound();');
  assert.ok(guard > 0 && guard < invoice.indexOf('prisma.invoice.findFirst'), 'refused before anything is read');
  const shell = read('components/customer/PortalShell.tsx');
  assert.match(shell, /label: 'Payments', icon: 'wallet', money: true \}/g);
  assert.equal(shell.match(/money: true/g)?.length, 2, 'both the sidebar and the quick bar mark Payments as money');
  assert.match(shell, /\.filter\(inEdition\)/);
  const overview = read('app/customer-portal/dashboard/page.tsx');
  assert.match(overview, /\{finance && totalOwed > 0 \? <Link/);
  assert.match(overview, /if \(!finance\) \{\n\s+\/\/ No estimate or balance items in this edition\./);
});

test('the estimate link page shows nothing and both estimate actions refuse', () => {
  const page = read('app/estimate/approve/[token]/page.tsx');
  const guard = page.indexOf('if (!financeInEdition())');
  assert.ok(guard > 0 && guard < page.indexOf('viewApprovalLink(token)'), 'the link is not even looked up');
  assert.match(page, /This link is no longer used/);
  const actions = read('lib/estimate-approval.ts');
  assert.equal(actions.match(/if \(!financeInEdition\(\)\) return NOT_IN_EDITION;/g)?.length, 2);
  const core = read('lib/estimate-approval-core.ts');
  assert.match(core, /if \(!financeInEdition\(\)\) return \{ state: 'not-found' \};/);
  assert.match(core, /if \(!financeInEdition\(\)\) return \{ ok: false, reason: 'not-waiting' \};/);
});

test('the server reads no money: no estimate, invoice, payment, refund, credit note or bank account', () => {
  const data = read('lib/customer-portal/data.ts');
  assert.match(data, /const \{ estimate: _estimate, invoice: _invoice, creditNotes: _creditNotes, payments: _payments, refunds: _refunds, \.\.\.jobCardOperationsSelect \} = jobCardItemSelect;/);
  assert.match(data, /select: jobCardSelect\(finance\)/);
  assert.match(data, /: \{ \.\.\.row, estimate: null, invoice: null, creditNotes: \[\], payments: \[\], refunds: \[\] \};/);
  assert.match(data, /bankName: finance, bankAccountName: finance, bankAccountNumber: finance/);
  assert.match(data, /if \(!financeInEdition\(\) \|\| i\.phase === 'cancelled'\) return 0;/);
  const jc = read('app/customer-portal/dashboard/services/jc/[id]/page.tsx');
  assert.match(jc, /\.\.\.jobCardSelect\(false\)/);
  assert.match(jc, /lines=\{null\}/);
});

test('the customer assistant has no estimate, payment or how-to-pay tool, and is told never to quote an amount', () => {
  const tools = read('lib/enyo/customer-tools.ts');
  assert.match(tools, /myVehicles, myJobs, jobStatus, \.\.\.\(financeInEdition\(\) \? MONEY_TOOLS : \[\]\),/);
  assert.equal(tools.match(/if \(!financeInEdition\(\)\) return NOT_IN_EDITION;/g)?.length, 3, 'each money tool refuses too');
  assert.match(tools, /if \(!financeInEdition\(\)\) return jobProgress\(i\);/);
  const route = read('app/api/enyo/chat/route.ts');
  assert.match(route, /Never state a price, cost, estimate, invoice total, balance, deposit, payment, refund or any other amount of money/);
  assert.match(route, /const money = !finance \? financeOffAnswer\(message, await info\(\)\) : null;/);
});

test('an old invoice link answers a real 404 (before the dashboard starts streaming), only while finance is off', () => {
  const mw = read('middleware.ts');
  assert.match(mw, /if \(!financeInEdition\(\) && MONEY_PAGE\.test\(pathname\)\) return gone\(request, requestId\);/);
  const src = mw.match(/const MONEY_PAGE = \/(.+)\/;/)?.[1];
  assert.ok(src, 'the pattern is there');
  const re = new RegExp(src);
  assert.ok(re.test('/customer-portal/dashboard/services/jc/abc123/invoice'));
  assert.ok(!re.test('/customer-portal/dashboard/services/jc/abc123'));
  assert.ok(!re.test('/customer-portal/dashboard/payments'), 'Payments still leads back to the overview');
});
