import { prisma } from '@ejo/database';
import { financeInEdition } from '@ejo/utils/edition';
import { loadBroadcasts, loadServices, type ServiceItem } from './data';
import { DAY_MS, mentionsAmount, naira } from './format';
import type { Tone } from './status';
import { YourBranch } from './words';

/**
 * The customer's notification feed — derived from the dates already on
 * their own records (estimate sent, work started, ready to collect, a
 * payment recorded…) plus live customer broadcasts. Nothing new is stored
 * except which items the customer has read (CustomerNotificationRead,
 * contract 5): keys `bc:<broadcastId>` and `<kind>:<recordId>:<event>`
 * with kind jc | pay.
 *
 * Finance off (operations-only edition): no estimate, payment or refund
 * notices, the wording of the rest says nothing about balances or refunds,
 * and an announcement whose title or text mentions an amount of money is
 * left out of the feed (and the bell) altogether.
 */


export type NoticeItem = {
  key: string;
  title: string;
  body: string;
  at: Date;
  href: string;
  icon: string;
  tone: Tone;
  read: boolean;
};

/** Only events from this window can be unread — older ones count as seen,
 * so a long-standing customer's first visit isn't a wall of "new". */
export const NOTICE_UNREAD_WINDOW_DAYS = 60;
/** How far back the feed reaches. */
export const NOTICE_FEED_DAYS = 365;
const FEED_LIMIT = 80;

function servicesEvents(items: ServiceItem[], finance: boolean): Omit<NoticeItem, 'read'>[] {
  const out: Omit<NoticeItem, 'read'>[] = [];
  if (!finance) return operationsEvents(items);
  for (const i of items) {
    const name = `${i.isServiceJobCard ? 'Service' : 'Job Card'} ${i.number}`;
    const car = i.vehicle.plate ? `${i.vehicle.label} (${i.vehicle.plate})` : i.vehicle.label;
    const add = (event: string, at: Date | null, title: string, body: string, icon: string, tone: Tone) => {
      if (at) out.push({ key: `jc:${i.id}:${event}`, title, body, at, href: i.href, icon, tone });
    };
    add('created', i.createdAt, `${name} opened`, `Your ${car} is checked in. We’ll keep you posted at every step.`, 'wrench', 'info');
    add('estimate', i.estimateNotifiedAt, `Your estimate for ${i.number} is ready`, i.money.estimateTotal !== null ? `Total ${naira(i.money.estimateTotal)}${(i.money.minDeposit ?? 0) > 0 ? ` — deposit before work starts ${naira(i.money.minDeposit ?? 0)}` : ''}. Open it to approve.` : 'Open it to see the details.', 'receipt', 'attention');
    add('started', i.workStartedAt, `Work started on ${i.number}`, `Our technicians are working on your ${car}.`, 'wrench', 'progress');
    add('completed', i.completedAt, `Work completed on ${i.number}`, 'All done — we’re getting it ready for you.', 'checkCircle', 'success');
    add('ready', i.readyAt, `${i.vehicle.label} is ready for collection`, `${name} is ready. Settle any balance and come and pick it up.`, 'parking', 'success');
    add('closed', i.closedAt, `${name} signed off`, 'Everything is settled and signed off.', 'checkCircle', 'success');
    add('collected', i.collectedAt, `${i.vehicle.label} collected`, `Thank you for choosing us! ${name} is complete.`, 'thumb', 'neutral');
    add('cancelled', i.cancelledAt, `${name} was cancelled`, i.money.netPaid > 0 ? 'Our team will talk to you about a refund of what you paid.' : 'This visit was cancelled.', 'ban', 'danger');
    for (const p of i.payments) {
      out.push({ key: `pay:${p.id}:recorded`, title: `Payment received — ${naira(p.amount)}`, body: `Thank you! Recorded against ${i.number}.`, at: p.recordedAt, href: '/customer-portal/dashboard/payments', icon: 'wallet', tone: 'success' });
    }
    for (const r of i.refunds) {
      out.push({ key: `pay:${r.id}:refunded`, title: `Refund recorded — ${naira(r.amount)}`, body: `Reference ${r.reference} on ${i.number}.`, at: r.recordedAt, href: '/customer-portal/dashboard/payments', icon: 'refund', tone: 'info' });
    }
  }
  return out;
}

/**
 * The Job Card events with finance off: progress only, nothing about
 * estimates, balances, payments or refunds, in the stepper's own words
 * (Checked in, Work in progress, Ready for collection, Collected). There is
 * no separate "signed off" notice: a Job Card closed before collection is
 * simply ready for collection.
 */
function operationsEvents(items: ServiceItem[]): Omit<NoticeItem, 'read'>[] {
  const out: Omit<NoticeItem, 'read'>[] = [];
  for (const i of items) {
    const name = `${i.isServiceJobCard ? 'Service' : 'Job Card'} ${i.number}`;
    const car = i.vehicle.plate ? `${i.vehicle.label} (${i.vehicle.plate})` : i.vehicle.label;
    const add = (event: string, at: Date | null, title: string, body: string, icon: string, tone: Tone) => {
      if (at) out.push({ key: `jc:${i.id}:${event}`, title, body, at, href: i.href, icon, tone });
    };
    add('created', i.createdAt, `${i.vehicle.label} checked in`, `${name}: your ${car} is with us. We’ll keep you posted at every step.`, 'car', 'info');
    add('started', i.workStartedAt, `Work in progress on ${i.number}`, `Our technicians are working on your ${car}.`, 'wrench', 'progress');
    add('completed', i.completedAt, `Work finished on ${i.number}`, `We’re getting your ${car} ready for collection.`, 'checkCircle', 'progress');
    add('ready', i.readyAt ?? (i.status === 'CLOSED' ? i.closedAt : null), `${i.vehicle.label} is ready for collection`, `${name} is ready. Come and pick it up whenever suits you.`, 'parking', 'success');
    add('collected', i.collectedAt, `${i.vehicle.label} collected`, `Thank you for choosing us! ${name} is complete.`, 'thumb', 'neutral');
    add('cancelled', i.cancelledAt, `${name} was cancelled`, `This visit was cancelled. ${YourBranch()} will contact you about anything still open.`, 'ban', 'danger');
  }
  return out;
}

/** The whole feed, newest first, with read state. */
export async function loadNotices(customer: { id: string; organisationId: string }): Promise<NoticeItem[]> {
  const now = Date.now();
  const [items, broadcasts] = await Promise.all([
    loadServices(customer.id),
    loadBroadcasts(customer.id, customer.organisationId),
  ]);
  const finance = financeInEdition();
  const events: Omit<NoticeItem, 'read'>[] = servicesEvents(items, finance);
  for (const b of broadcasts) {
    // Finance off: an announcement that quotes an amount is not shown at all.
    if (!finance && (mentionsAmount(b.title) || mentionsAmount(b.message))) continue;
    events.push({ key: `bc:${b.id}`, title: b.title, body: b.message, at: b.startsAt, href: '/customer-portal/dashboard/notifications', icon: 'megaphone', tone: b.category === 'URGENT' || b.category === 'SECURITY_ALERT' ? 'danger' : b.category === 'IMPORTANT' ? 'attention' : 'info' });
  }
  const recent = events
    .filter((e) => e.at.getTime() <= now + 60_000 && now - e.at.getTime() <= NOTICE_FEED_DAYS * DAY_MS)
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, FEED_LIMIT);
  const candidateKeys = recent.filter((e) => now - e.at.getTime() <= NOTICE_UNREAD_WINDOW_DAYS * DAY_MS).map((e) => e.key);
  const reads = candidateKeys.length
    ? await prisma.customerNotificationRead.findMany({ where: { customerId: customer.id, key: { in: candidateKeys } }, select: { key: true } })
    : [];
  const readSet = new Set(reads.map((r) => r.key));
  const candidates = new Set(candidateKeys);
  return recent.map((e) => ({ ...e, read: !candidates.has(e.key) || readSet.has(e.key) }));
}

/** Keys the customer may mark read: only ones that are really in their own feed. */
export async function ownNoticeKeys(customer: { id: string; organisationId: string }): Promise<Set<string>> {
  const notices = await loadNotices(customer);
  return new Set(notices.filter((n) => !n.read).map((n) => n.key));
}
