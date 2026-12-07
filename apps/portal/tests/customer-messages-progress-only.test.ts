/**
 * This edition (finance off, one workshop): what a customer receives speaks
 * only about their vehicle's progress and support. No estimate, invoice,
 * payment, balance, deposit, refund, "settled" or storage charges in the
 * job emails, the welcome, the WhatsApp step messages or the staff "job
 * closed" email; "the workshop", never "the branch". The money wording stays
 * in the code behind financeInEdition(), for when finance is switched on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EDITION, financeInEdition } from '@ejo/utils/edition';
import { renderCustomerWelcomeEmail, CUSTOMER_PORTAL_FEATURES } from '../lib/email-templates/customer-welcome';
import { renderCustomerJobCardAcknowledgmentEmail } from '../lib/email-templates/customer-job-card-acknowledgment';
import { renderCustomerReadyForCollectionEmail } from '../lib/email-templates/customer-ready-for-collection';
import { renderCustomerJobCardClosedEmail } from '../lib/email-templates/customer-job-card-closed';
import { renderCustomerJobCardCancelledEmail } from '../lib/email-templates/customer-job-card-cancelled';
import { renderCustomerVehicleCheckedOutEmail } from '../lib/email-templates/customer-vehicle-checked-out';
import { renderCustomerCollectionOverdueEmail } from '../lib/email-templates/customer-collection-overdue';
import { renderJobCardClosedStaffEmail } from '../lib/email-templates/job-card-closed-staff';
import { custodyReminderMessage, JOB_CARD_NOTICES, jobCardNoticeMessage, readyForCollectionMessage, welcomeMessage } from '../lib/whatsapp-messages';

const MONEY = /estimate|invoice|payment|\bpaid\b|\bpay\b|balance|deposit|settle|refund|charges|₦|naira/i;
const BRANCH = /\bthe branch\b|\byour branch\b|>Branch</i;

/** The words of an email: no tags, no styles. */
const words = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

const base = { customerName: 'Ada Example', jobNumber: 'JC-2026-000123', vehicleDescription: 'Toyota Camry (EKY 482 KJ)', dashboardUrl: 'https://my.example.com/customer-portal/dashboard', logoUrl: 'https://my.example.com/l.png', companyName: 'Demo Autocare', branchName: 'Ota Workshop' };

test('this edition: finance off, one workshop', () => {
  assert.equal(financeInEdition(), false);
  assert.equal(EDITION.multiBranch, false);
});

test('the job emails speak only about progress, and say "Workshop", not "Branch"', () => {
  const emails: [string, string][] = [
    ['checked in', renderCustomerJobCardAcknowledgmentEmail({ ...base, complaints: ['Brake noise'], departmentName: 'Workshop' })],
    ['checked in, service became a repair', renderCustomerJobCardAcknowledgmentEmail({ ...base, complaints: [], departmentName: 'Workshop', escalatedFromServiceNumber: 'VS-2026-000004' })],
    ['ready for collection', renderCustomerReadyForCollectionEmail({ ...base, dueDate: 'Tuesday, 20/10/2026' })],
    ['collection reminder', renderCustomerReadyForCollectionEmail({ ...base, dueDate: 'Tuesday, 20/10/2026', reminderNumber: 2 })],
    ['closed', renderCustomerJobCardClosedEmail(base)],
    ['cancelled', renderCustomerJobCardCancelledEmail(base)],
    ['collected', renderCustomerVehicleCheckedOutEmail({ ...base, collectedByName: 'Emeka Example' })],
    ['still with us after cancelling', renderCustomerCollectionOverdueEmail({ ...base, daysSinceCancellationLabel: '5 days', reminderNumber: 1 })],
    ['staff: job closed', renderJobCardClosedStaffEmail({ recipientName: 'Bola', jobNumber: base.jobNumber, customerName: base.customerName, closedByName: 'Chidi', jobCardUrl: 'https://p.example.com/jc', logoUrl: base.logoUrl, companyName: base.companyName, branchName: base.branchName, departmentName: 'Workshop' })],
  ];
  for (const [what, html] of emails) {
    const text = words(html);
    assert.doesNotMatch(text, MONEY, what);
    assert.doesNotMatch(text, BRANCH, what);
  }
  const checkedIn = words(emails[0]![1]);
  assert.match(checkedIn, /Workshop Ota Workshop/, 'the details say "Workshop: <name>"');
  assert.match(checkedIn, /when work starts and when your vehicle is ready for collection/);
  assert.match(words(emails[4]![1]), /is now closed\. The full record stays available in your customer portal\./);
  assert.match(words(emails[8]![1]), /closed Job Card JC-2026-000123 for Ada Example\. The record is now read-only\./);
  assert.match(words(emails[2]![1]), /If you need more time, please let us know\./);
});

test('the welcome describes progress, vehicles and service history, messages and support only', () => {
  assert.equal(CUSTOMER_PORTAL_FEATURES.length, 4);
  for (const f of CUSTOMER_PORTAL_FEATURES) assert.doesNotMatch(f, MONEY, f);
  assert.ok(CUSTOMER_PORTAL_FEATURES.some((f) => /checked in, inspection, work in progress, ready for collection and collected/.test(f)), 'the same steps as the portal');
  assert.ok(CUSTOMER_PORTAL_FEATURES.some((f) => /service history/.test(f)));
  assert.ok(CUSTOMER_PORTAL_FEATURES.some((f) => /customer care/.test(f)));
  const { html } = renderCustomerWelcomeEmail({ kind: 'welcome', customerName: 'Ada', email: 'ada@example.com', setPasswordUrl: 'https://x.example.com/r?token=t', setPasswordHours: 72, signInUrl: 'https://x.example.com/customer-portal', logoUrl: base.logoUrl, companyName: base.companyName, branchName: base.branchName });
  assert.doesNotMatch(words(html), MONEY);
  assert.match(words(html), /or ask the workshop to send a new one/);
  // Finance on: the old list stays in the code.
  const src = readFileSync(join(__dirname, '..', '..', 'lib', 'email-templates', 'customer-welcome.ts'), 'utf8');
  assert.match(src, /'See your estimates, what you have paid and what is still due\.'/);
});

test('every WhatsApp step message speaks only about progress', () => {
  const workshop = { name: 'Demo Autocare', phone: '0800 000 0001', address: '1 Example Road, Ota' };
  const v = { make: 'Toyota', model: 'Camry', plateNumber: 'EKY 482 KJ' };
  for (const notice of JOB_CARD_NOTICES) {
    const m = jobCardNoticeMessage({ notice, customerName: 'Ada Example', vehicle: v, jobNumber: 'JC-1', collectedByName: 'C D', portalUrl: 'https://x.example.com', workshop });
    assert.doesNotMatch(m, MONEY, notice);
  }
  assert.match(jobCardNoticeMessage({ notice: 'CLOSED', customerName: 'A B', vehicle: v, jobNumber: 'JC-1', portalUrl: null, workshop }), /is now closed\. The full record stays in your customer portal\./);
  assert.match(jobCardNoticeMessage({ notice: 'CHECKED_IN', customerName: 'A B', vehicle: v, jobNumber: 'JC-1', portalUrl: null, workshop }), /We will keep you posted at each step\./);
  assert.doesNotMatch(readyForCollectionMessage({ customerName: 'A B', vehicle: v, jobNumber: 'JC-1', balance: 5000, workshop }), MONEY);
  assert.doesNotMatch(custodyReminderMessage({ kind: 'READY', customerName: 'A B', vehicle: v, jobNumber: 'JC-1', collectBy: new Date('2026-11-25T10:00:00Z'), workshop }), MONEY);
  assert.doesNotMatch(welcomeMessage({ kind: 'welcome', customerName: 'A B', email: 'a@example.com', signInUrl: 'x', setPasswordUrl: 'y', hours: 72, workshop }), MONEY);
});
