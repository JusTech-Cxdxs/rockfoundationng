'use server';
import { lagosDayMonth } from '@ejo/utils/dates';
import { getDataExchangeDashboardItems } from '@/lib/actions/data-exchange';
import { logFailure } from '@/lib/log';

import { countOpenIntegrityAlerts } from './integrity';
import { ageingReport } from '@/lib/money/statements-server';
import { prisma, type Prisma } from '@ejo/database';
import { stageWhere } from '@/lib/job-flow';
import { allows, getPrincipal, myOrganisationId, reachWhere, jobCardReach } from '@/lib/authz/server';
import { STORE_COST_PERMISSIONS } from '@/lib/authz/catalogue';
import { reaches } from '@/lib/notification-rules';
import { getWorkflowActionItems } from './workflow-actions';
import { getMyWorkItems } from './my-work';
import { getSchedulingDashboardItems } from './scheduling';
import { requireUser, currentUserIsMasterAdmin, listEligibleManagersForBranch } from './workshop';
import { writeAuditLog } from '@/lib/workshop-core';
import { moduleIsOn } from '@/lib/modules';

export type DashboardNotification = {
  id: string;
  kind: 'PRICING_ALERT' | 'CANCELLATION_REQUEST' | 'CLOSE_REQUEST' | 'JOB_CARD_APPROVAL' | 'TECHNICIAN_ASSIGNMENT' | 'WORKFLOW' | 'SCHEDULING';
  title: string;
  detail: string;
  url: string;
  createdAt: Date;
};

/**
 * Pending items that need this viewer's attention: the Owner sees approvals
 * and requests waiting on them, a technician their pending assignments,
 * Platform Administrator everything pending in the branch.
 */
export async function getDashboardNotifications(): Promise<DashboardNotification[]> {
  try {
    return await getDashboardNotificationsInner();
  } catch (err) {
    // Every page's layout loads this, so a failure (a pending migration, a
    // database hiccup) shows no notifications instead of breaking navigation.
    logFailure('Failed to load dashboard notifications', err);
    return [];
  }
}

async function getDashboardNotificationsInner(): Promise<DashboardNotification[]> {
  const user = await requireUser();
  // Each module's items start now and run alongside the Workshop checks
  // below, so the wait is the slowest module, not the sum. A module switched
  // off (lib/modules.ts) is not even asked.
  const storeOn = moduleIsOn('inventory');
  const workflowP = getWorkflowActionItems().catch(() => []);
  const myWorkP = getMyWorkItems().catch(() => []);
  const isMasterAdmin = await currentUserIsMasterAdmin();
  const notifications: DashboardNotification[] = [];

  const fullUser = await prisma.user.findUnique({ where: { id: user.id }, select: { branchId: true } });
  const branchId = fullUser?.branchId ?? null;

  // Management items: Platform Administrator, or an eligible Owner at their own
  // branch. Never shown to other staff.
  let isEligibleManagerAnywhere = isMasterAdmin;
  if (!isMasterAdmin && branchId) {
    const managers = await listEligibleManagersForBranch(branchId).catch(() => ({ supervisors: [] as { id: string }[], usingFallback: true }));
    isEligibleManagerAnywhere = managers.supervisors.some((m) => m.id === user.id);
  }

  if (isEligibleManagerAnywhere) {
    const [openAlerts, pendingCancellations, pendingCloses] = await Promise.all([
      // Pricing alerts are the Store's (parts at their goods-receipt cost): only where the Store is on.
      storeOn ? prisma.pricingAlert.findMany({
        where: { status: 'OPEN', part: isMasterAdmin ? undefined : { branchId: branchId ?? undefined } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, severity: true, createdAt: true, part: { select: { id: true, name: true, branchId: true } } },
      }) : [],
      prisma.cancellationRequest.findMany({
        where: { status: 'PENDING', jobCard: isMasterAdmin ? undefined : { branchId: branchId ?? undefined } },
        orderBy: { requestedAt: 'desc' },
        take: 10,
        select: { id: true, requestedAt: true, jobCard: { select: { id: true, jobNumber: true } } },
      }),
      prisma.closeRequest.findMany({
        where: { status: 'PENDING', jobCard: isMasterAdmin ? undefined : { branchId: branchId ?? undefined } },
        orderBy: { requestedAt: 'desc' },
        take: 10,
        select: { id: true, requestedAt: true, jobCard: { select: { id: true, jobNumber: true } } },
      }),
    ]);

    for (const alert of openAlerts) {
      const severityLabel = alert.severity === 'CRITICAL_LOSS' ? 'Critical Loss' : alert.severity === 'DEFICIT' ? 'Margin Deficit' : 'Margin Boost';
      notifications.push({
        id: `pricing-${alert.id}`,
        kind: 'PRICING_ALERT',
        title: `${severityLabel} — ${alert.part.name}`,
        detail: 'Open Pricing Alert needs a pricing decision.',
        url: `/inventory/pricing?branchId=${alert.part.branchId}`,
        createdAt: alert.createdAt,
      });
    }
    for (const req of pendingCancellations) {
      notifications.push({
        id: `cancel-${req.id}`,
        kind: 'CANCELLATION_REQUEST',
        title: `Cancellation requested — ${req.jobCard.jobNumber}`,
        detail: 'Waiting on your approve or decline.',
        url: `/workshop/job-cards/${req.jobCard.id}#cancellation-request`,
        createdAt: req.requestedAt,
      });
    }
    for (const req of pendingCloses) {
      notifications.push({
        id: `close-${req.id}`,
        kind: 'CLOSE_REQUEST',
        title: `Close requested — ${req.jobCard.jobNumber}`,
        detail: 'Waiting on your approve or decline.',
        url: `/workshop/job-cards/${req.jobCard.id}#close-request`,
        createdAt: req.requestedAt,
      });
    }
  }

  // Personal items: Job Cards waiting on this viewer's review as supervisor,
  // or on their accept/reject as assigned technician. Shown regardless of
  // management status. Both steps belong to the full flow (money on): in this
  // edition the Job Card has no review or accept/reject step (the desk's
  // check-in approves it), so nothing is asked that could never be cleared.
  const fullFlow = moduleIsOn('money');
  const none = Promise.resolve([] as { id: string; jobNumber: string; createdAt: Date }[]);
  const [pendingReviews, pendingAssignments] = await Promise.all([
    !fullFlow ? none : prisma.jobCard.findMany({
      where: { supervisorId: user.id, approvalStatus: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, jobNumber: true, createdAt: true },
    }),
    !fullFlow ? none : prisma.jobCard.findMany({
      // Not once the work is done; nothing left to accept.
      where: { assignedTechnicianId: user.id, technicianAcceptanceStatus: 'PENDING', status: { notIn: ['COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT', 'CANCELLED'] } },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, jobNumber: true, createdAt: true },
    }),
  ]);
  for (const jc of pendingReviews) {
    notifications.push({
      id: `review-${jc.id}`,
      kind: 'JOB_CARD_APPROVAL',
      title: `Review needed — ${jc.jobNumber}`,
      detail: 'This Job Card is waiting on your own review.',
      url: `/workshop/job-cards/${jc.id}#review-approval`,
      createdAt: jc.createdAt,
    });
  }
  for (const jc of pendingAssignments) {
    notifications.push({
      id: `assign-${jc.id}`,
      kind: 'TECHNICIAN_ASSIGNMENT',
      title: `New assignment — ${jc.jobNumber}`,
      detail: 'Respond to accept or reject this Job Card.',
      url: `/workshop/job-cards/${jc.id}#technician-response`,
      createdAt: jc.createdAt,
    });
  }
  for (const w of await workflowP) notifications.push({ ...w, kind: 'WORKFLOW' });
  for (const w of await myWorkP) notifications.push({ ...w, kind: 'WORKFLOW' });
  // Scheduling: my appointments today, and any cancelled in the last day.
  for (const w of await getSchedulingDashboardItems().catch(() => [])) notifications.push({ ...w, kind: 'SCHEDULING' });
  // Data Exchange: imports waiting for this approver (never their own), and their own approved or sent back.
  for (const w of await getDataExchangeDashboardItems().catch(() => [])) notifications.push({ ...w, kind: 'WORKFLOW' });
  // Integrity watch reviewers: new alerts (never ones about themselves).
  const integrity = await countOpenIntegrityAlerts().catch(() => ({ open: 0, high: 0 }));
  if (integrity.open) {
    notifications.push({
      id: 'integrity-new', kind: 'WORKFLOW', url: '/integrity?status=NEW', createdAt: new Date(),
      title: `${integrity.open} new integrity alert${integrity.open === 1 ? '' : 's'} to review`,
      detail: integrity.high ? `${integrity.high} high — unusual money, parts, gate or access activity` : 'Unusual money, parts, gate or access activity',
    });
  }
  return notifications.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function createAnnouncement(message: string, expiresAt: Date | null): Promise<void> {
  const user = await requireUser();
  const isMasterAdmin = await currentUserIsMasterAdmin();
  const fullUser = await prisma.user.findUnique({ where: { id: user.id }, select: { organisationId: true, branchId: true } });
  if (!fullUser?.organisationId) {
    throw new Error('Your account has no organisation assigned yet.');
  }
  if (!isMasterAdmin) {
    const managers = fullUser.branchId ? await listEligibleManagersForBranch(fullUser.branchId).catch(() => ({ supervisors: [] as { id: string }[], usingFallback: true })) : { supervisors: [] as { id: string }[], usingFallback: true };
    if (!managers.supervisors.some((m) => m.id === user.id)) {
      throw new Error('Only the Owner can post an announcement.');
    }
  }
  const trimmed = message.trim();
  if (!trimmed) {
    throw new Error('Write the announcement text.');
  }
  const announcement = await prisma.announcement.create({
    data: { organisationId: fullUser.organisationId, message: trimmed, expiresAt, createdById: user.id },
  });
  await writeAuditLog({ userId: user.id, action: 'announcement.created', entityType: 'Announcement', entityId: announcement.id, metadata: { message: trimmed } });
}

export async function deactivateAnnouncement(announcementId: string): Promise<void> {
  const user = await requireUser();
  // Same people who may post one: the Owner of their branch (or Platform Administrator),
  // and only within their own organisation — or whoever posted it.
  const [a, me, isMasterAdmin] = await Promise.all([
    prisma.announcement.findUnique({ where: { id: announcementId }, select: { organisationId: true, createdById: true } }),
    prisma.user.findUnique({ where: { id: user.id }, select: { organisationId: true, branchId: true } }),
    currentUserIsMasterAdmin(),
  ]);
  if (!a || (!isMasterAdmin && a.organisationId !== me?.organisationId)) throw new Error('Announcement not found.');
  if (!isMasterAdmin && a.createdById !== user.id) {
    const managers = me?.branchId ? await listEligibleManagersForBranch(me.branchId).catch(() => ({ supervisors: [] as { id: string }[] })) : { supervisors: [] as { id: string }[] };
    if (!managers.supervisors.some((m) => m.id === user.id)) throw new Error('Only the Owner can take an announcement down.');
  }
  await prisma.announcement.update({ where: { id: announcementId }, data: { isActive: false } });
  await writeAuditLog({ userId: user.id, action: 'announcement.deactivated', entityType: 'Announcement', entityId: announcementId, metadata: {} });
}

export async function listActiveAnnouncements(organisationId: string) {
  await requireUser();
  // Only the person's own organisation — the id passed in is never trusted.
  const mine = await myOrganisationId();
  const p = await getPrincipal();
  if (!p.isSuperAdmin && mine !== organisationId) return [];
  return prisma.announcement.findMany({
    where: { organisationId, isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    orderBy: { createdAt: 'desc' },
    include: { createdBy: { select: { fullName: true } } },
  });
}

export type DashboardTrendPoint = { label: string; jobCardsOpened: number; collected: number; refunded: number; net: number };

/** Day-by-day figures for the last 14 working days ending today (weekends
 * and Nigerian public holidays skipped). Money collected and refunded are
 * shown separately, so a refund day never shows as negative revenue. */
export async function getDashboardTrend(): Promise<DashboardTrendPoint[]> {
  await requireUser();
  const { dayKind, lagosYmd } = await import('@/lib/nigeria-calendar');
  const days: string[] = [];
  const d = new Date(`${lagosYmd(new Date())}T12:00:00+01:00`);
  while (days.length < 14) {
    const ymd = d.toISOString().slice(0, 10);
    if (dayKind(ymd).working) days.unshift(ymd);
    d.setUTCDate(d.getUTCDate() - 1);
  }
  const start = new Date(`${days[0]}T00:00:00+01:00`);
  // Same reach as the lists (a branch-scoped person sees their branch).
  // Amounts only for people allowed to see business figures; they are never
  // sent to anyone else's browser.
  const [reach, money] = await Promise.all([jobCardReach(), allows('analytics.business.view')]);
  const viaJob = { jobCard: reach };
  const none = Promise.resolve([] as { recordedAt: Date; amount: unknown }[]);
  const [jobCards, payments, refunds] = await Promise.all([
    prisma.jobCard.findMany({ where: { ...reach, createdAt: { gte: start } }, select: { createdAt: true } }),
    money ? prisma.payment.findMany({ where: { ...viaJob, recordedAt: { gte: start } }, select: { recordedAt: true, amount: true } }) : none,
    money ? prisma.refund.findMany({ where: { ...viaJob, recordedAt: { gte: start } }, select: { recordedAt: true, amount: true } }) : none,
  ]);
  const onDay = (t: Date, ymd: string) => lagosYmd(t) === ymd;
  return days.map((ymd) => {
    const collected = payments.filter((p: { recordedAt: Date }) => onDay(p.recordedAt, ymd)).reduce((n: number, p: { amount: unknown }) => n + Number(p.amount), 0);
    const refunded = refunds.filter((r: { recordedAt: Date }) => onDay(r.recordedAt, ymd)).reduce((n: number, r: { amount: unknown }) => n + Number(r.amount), 0);
    return {
      label: lagosDayMonth(new Date(`${ymd}T12:00:00+01:00`)),
      jobCardsOpened: jobCards.filter((j: { createdAt: Date }) => onDay(j.createdAt, ymd)).length,
      collected: Math.round(collected * 100) / 100,
      refunded: Math.round(refunded * 100) / 100,
      net: Math.round((collected - refunded) * 100) / 100,
    };
  });
}

export type NeedsAttentionSummary = {
  openPricingAlerts: number;
  pendingApprovals: number;
  pendingAssignments: number;
};

/** "Start your day" counts, derived from the same list the bell shows so
 * the two always agree. */
export async function getNeedsAttentionSummary(): Promise<NeedsAttentionSummary> {
  const notifications = await getDashboardNotifications();
  return {
    openPricingAlerts: notifications.filter((n) => n.kind === 'PRICING_ALERT').length,
    pendingApprovals: notifications.filter((n) => n.kind === 'CANCELLATION_REQUEST' || n.kind === 'CLOSE_REQUEST' || n.kind === 'JOB_CARD_APPROVAL').length,
    pendingAssignments: notifications.filter((n) => n.kind === 'TECHNICIAN_ASSIGNMENT').length,
  };
}

export type GlanceTile = { label: string; value: number; hint: string; href: string; tone: 'primary' | 'info' | 'warning' | 'error' | 'success' | 'muted' };

/** One tile per area, each linking to its list. All counts in one parallel
 * round (cheap indexed counts). */
export async function getPlatformGlance(): Promise<GlanceTile[]> {
  await requireUser();
  const dayStart = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })}T00:00:00+01:00`);
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  const n = (p: Promise<number>) => p.catch(() => 0);
  // Each tile counts what its list would show this person (same reach rules).
  const [work, store, me] = await Promise.all([
    jobCardReach(),
    reachWhere('store.view'),
    requireUser().then((u) => prisma.user.findUnique({ where: { id: u.id }, select: { id: true, organisationId: true, branchId: true, departmentId: true, roles: { select: { role: { select: { slug: true } } } } } })),
  ]);
  // The Store's tiles only while it is on (lib/modules.ts).
  const storeOn = moduleIsOn('inventory');
  const off = Promise.resolve(0);
  const [jcActive, prsOpen, broadcasts, grnsToday] = await Promise.all([
    n(prisma.jobCard.count({ where: { AND: [work, stageWhere('open') as Prisma.JobCardWhereInput] } })),
    storeOn ? n(prisma.partRequestSlip.count({ where: { ...store, status: { in: ['PENDING_HOD_APPROVAL', 'PENDING_STORE_APPROVAL', 'APPROVED'] } } })) : off,
    // Only the broadcasts addressed to this person (never customers' ones),
    // matching what their bell shows.
    n(prisma.broadcast.findMany({ where: { organisationId: me?.organisationId ?? '__none__', isActive: true, startsAt: { lte: new Date() }, OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] }, select: { audience: true, audienceIds: true }, take: 500 })
      .then((list: { audience: string; audienceIds: string[] }[]) => list.filter((b) => reaches(b, { branchId: me?.branchId ?? null, departmentId: me?.departmentId ?? null, roleSlugs: (me?.roles ?? []).map((r: { role: { slug: string } }) => r.role.slug) })).length)),
    storeOn ? n(prisma.goodsReceipt.count({ where: { ...store, receivedAt: { gte: dayStart, lt: dayEnd } } })) : off,
  ]);
  const p = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;
  // Each tile only for the people whose work it is (same rule as its page).
  const [cw, cs, ccost, cgrn, ccare, ccomplaints, cbook, cdesk, ctakings] = await Promise.all([allows('workshop.view'), allows('store.view'), Promise.all(STORE_COST_PERMISSIONS.map((k) => allows(k))).then((xs) => xs.some(Boolean)), allows('store.grn.record'), allows('crm.manage'), allows('support.tickets.manage'), allows('workshop.appointment.view'), allows('workshop.job_card.create'), allows('money.takings.view')]);
  // Customer care: calls due today or overdue, and complaints still open (what the Callbacks and Complaints pages list).
  const careFence = ccare ? await reachWhere('crm.manage', { lens: false }) : null;
  const [callsDue, complaintsOpen] = await Promise.all([
    careFence && me?.organisationId ? n(prisma.followUp.count({ where: { organisationId: me.organisationId, status: 'OPEN', dueAt: { lt: dayEnd }, ...(careFence.branchId ? { OR: [{ branchId: careFence.branchId }, { branchId: null }] } : {}) } })) : off,
    ccomplaints && me?.organisationId ? n(prisma.supportTicket.count({ where: { organisationId: me.organisationId, kind: 'COMPLAINT', status: { in: ['OPEN', 'WAITING_ON_CUSTOMER', 'ON_HOLD'] } } })) : off,
  ]);
  // Front desk: today's bookings (and how many still to confirm), vehicles ready to hand back. Accounts: money in today, invoices past their due date.
  const today = new Date(dayStart.getTime() + 3_600_000).toISOString().slice(0, 10);
  const [bookedToday, toConfirm, readyNow, paidToday, pastDue] = await Promise.all([
    cbook && me?.organisationId ? n(prisma.appointment.count({ where: { organisationId: me.organisationId, day: today, status: { in: ['REQUESTED', 'CONFIRMED', 'ARRIVED'] } } })) : off,
    cbook && me?.organisationId ? n(prisma.appointment.count({ where: { organisationId: me.organisationId, status: 'REQUESTED', day: { gte: today } } })) : off,
    cdesk ? n(prisma.jobCard.count({ where: { AND: [work, stageWhere('ready') as Prisma.JobCardWhereInput] } })) : off,
    ctakings ? n(prisma.payment.count({ where: { recordedAt: { gte: dayStart, lt: dayEnd }, jobCard: work } })) : off,
    // Customers with money past its due date (the statement's own rule: invoice less payments and credit notes).
    ctakings && me?.organisationId ? n(ageingReport({ organisationId: me.organisationId }).then((r) => r.customers.filter((c) => c.overdue > 0.004).length)) : off,
  ]);
  const NEED: Record<string, boolean> = { '/workshop/bookings': cbook, '/workshop/job-cards?stage=ready': cdesk, '/money/statements': ctakings, '/workshop/job-cards?stage=open': cw, '/workshop/parts-requests': cs && storeOn, '/inventory/goods-receipts': (ccost || cgrn) && storeOn, '/notifications?tab=broadcasts': true, '/crm/callbacks': ccare, '/crm/complaints': ccomplaints };
  const tiles: GlanceTile[] = [
    { label: 'Bookings today', value: bookedToday, hint: toConfirm ? `${toConfirm} to confirm` : 'All confirmed', href: '/workshop/bookings', tone: toConfirm ? 'warning' : 'info' },
    { label: 'Ready for collection', value: readyNow, hint: 'Call the customer to collect', href: '/workshop/job-cards?stage=ready', tone: readyNow ? 'success' : 'muted' },
    { label: 'Payments today', value: paidToday, hint: pastDue ? `${pastDue} customer${pastDue === 1 ? '' : 's'} past due` : 'Nobody past due', href: '/money/statements', tone: pastDue ? 'warning' : 'success' },
    { label: 'Calls due today', value: callsDue, hint: 'Callbacks, overdue included', href: '/crm/callbacks', tone: callsDue ? 'warning' : 'muted' },
    { label: 'Open complaints', value: complaintsOpen, hint: 'Being put right', href: '/crm/complaints', tone: complaintsOpen ? 'error' : 'muted' },
    { label: 'Job Cards in the workshop', value: jcActive, hint: 'Checked in, not yet collected', href: '/workshop/job-cards?stage=open', tone: 'primary' },
    { label: 'Parts requests open', value: prsOpen, hint: 'Awaiting approval or release', href: '/workshop/parts-requests', tone: prsOpen ? 'warning' : 'muted' },
    { label: 'Goods received today', value: grnsToday, hint: p(grnsToday, 'goods receipt', 'goods receipts'), href: '/inventory/goods-receipts', tone: 'success' },
    { label: 'Live broadcasts', value: broadcasts, hint: 'Running now', href: '/notifications?tab=broadcasts', tone: 'success' },
  ];
  return tiles.filter((t) => NEED[t.href] ?? true);
}
