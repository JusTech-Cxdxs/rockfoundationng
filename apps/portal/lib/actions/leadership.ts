'use server';

import { prisma, type Prisma } from '@ejo/database';
import { stageWhere } from '@/lib/job-flow';
import { allows, authorize, getPrincipal, myOrganisationId, reachWhere } from '@/lib/authz/server';
import { scopeFor } from '@/lib/authz/catalogue';
import { lagosYmd } from '@/lib/nigeria-calendar';
import { jobIsLate, jobStatuses } from '@/lib/job-runs';
import { schemaHealth } from '@/lib/schema-health';
import { enyoReady } from '@/lib/enyo/settings';
import type { SchemaVerdict } from '@/lib/schema-health-core';
import { moduleIsOn } from '@/lib/modules';
import { isOffPermission } from '@/lib/edition';
import { EDITION } from '@ejo/utils/edition';
import { AUDIT_EVENTS, rollingSince } from '@/lib/audit-filters';
import { listedStaffWhere, staffStatusWhere } from '@/lib/staff-scope';

/**
 * The two overview panels on the dashboard for the people who run the
 * organisation and the people who run its systems. Counts and totals only
 * (no customer details, no message text), computed here on the server with
 * the same fences as every page:
 *
 *  - leadership (analytics.business.view): work in the workshop, decisions
 *    waiting and how long, customer support, and each branch side by side —
 *    the viewer's reach (their branch, or the whole organisation);
 *  - IT (audit.view): people and sign-ins, errors, scheduled jobs, the
 *    database version, Enyo, support mailboxes — the viewer's organisation.
 */

const OPEN_JC = ['CLOSED', 'CHECKED_OUT', 'CANCELLED'] as const;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const hoursSince = (d: Date | null | undefined, now: number) => (d ? Math.max(0, Math.round((now - d.getTime()) / 3_600_000)) : null);

/** The branches this person sees, always inside their own organisation (also for the platform team). */
async function myBranches(key: 'analytics.business.view'): Promise<string[]> {
  const reach = await reachWhere(key);
  const org = await myOrganisationId();
  const all = org ? (await prisma.branch.findMany({ where: { businessUnit: { organisationId: org } }, select: { id: true } })).map((b) => b.id) : [];
  const b = reach.branchId;
  if (typeof b === 'string') return all.includes(b) ? [b] : [];
  if (b && typeof b === 'object' && 'in' in b) return b.in.filter((id) => all.includes(id));
  return all;
}

export type Waiting = { key: string; label: string; count: number; oldestHours: number | null; href: string };
export type BranchRow = { id: string; name: string; inWorkshop: number; ready: number; openedThisMonth: number; collectedThisMonth: number };
export type LeadershipPulse = {
  asOf: Date;
  scope: 'organisation' | 'branch';
  workshop: { jobCardsIn: number; ready: number; awaitingParts: number; awaitingCustomer: number; turnaroundHours: number | null; checkedOut30d: number };
  waiting: Waiting[];
  support: { open: number; late: number; unassigned: number; csat: number | null; csatResponses: number } | null;
  branches: BranchRow[];
};

export async function getLeadershipPulse(): Promise<LeadershipPulse> {
  await authorize('analytics.business.view', undefined, 'getLeadershipPulse', 'This overview is for the Owner.');
  const branchIds = await myBranches('analytics.business.view');
  const reach = await reachWhere('analytics.business.view');
  const org = await myOrganisationId();
  const now = Date.now();
  const monthStart = new Date(`${lagosYmd(new Date()).slice(0, 8)}01T00:00:00+01:00`);
  const since30 = new Date(now - 30 * 86_400_000);
  const inB = { branchId: { in: branchIds } };
  const jcOpen = { ...inB, status: { notIn: [...OPEN_JC] } };
  // Queues of a module that is switched off (lib/modules.ts) are not counted, nor listed.
  const storeOn = moduleIsOn('inventory');
  const none = Promise.resolve({ _count: { _all: 0 }, _min: { createdAt: null as Date | null } });

  const [jcIn, jcReady, parts, customer, out30, estSup, estMgr, prsHod, prsStore, branches, jcByBranch, readyByBranch, openedJc, payJc] = await Promise.all([
    // The workshop figures count what the lists they open show: Job Cards ?stage=open / ready / parts
    // (lib/job-flow stageWhere) and Vehicles in custody ?filter=awaiting (estimate sent, waiting for the customer).
    prisma.jobCard.count({ where: { AND: [inB, stageWhere('open') as Prisma.JobCardWhereInput] } }),
    prisma.jobCard.count({ where: { AND: [inB, stageWhere('ready') as Prisma.JobCardWhereInput] } }),
    prisma.jobCard.count({ where: { AND: [inB, stageWhere('parts') as Prisma.JobCardWhereInput] } }),
    prisma.jobCard.count({ where: { ...inB, status: 'AWAITING_CUSTOMER_APPROVAL', estimate: { customerNotifiedAt: { not: null } } } }),
    prisma.jobCard.findMany({ where: { ...inB, checkedOutAt: { gte: since30 } }, select: { createdAt: true, checkedOutAt: true }, take: 2000 }),
    prisma.estimate.aggregate({ where: { status: 'SUBMITTED', jobCard: inB }, _count: { _all: true }, _min: { submittedAt: true } }),
    prisma.estimate.aggregate({ where: { status: 'APPROVED', jobCard: inB }, _count: { _all: true }, _min: { approvedAt: true } }),
    storeOn ? prisma.partRequestSlip.aggregate({ where: { status: 'PENDING_HOD_APPROVAL', jobCard: inB }, _count: { _all: true }, _min: { createdAt: true } }) : none,
    storeOn ? prisma.partRequestSlip.aggregate({ where: { status: 'PENDING_STORE_APPROVAL', jobCard: inB }, _count: { _all: true }, _min: { createdAt: true } }) : none,
    prisma.branch.findMany({ where: { id: { in: branchIds }, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.jobCard.groupBy({ by: ['branchId'], where: jcOpen, _count: { _all: true } }),
    prisma.jobCard.groupBy({ by: ['branchId'], where: { ...inB, status: 'READY_FOR_COLLECTION' }, _count: { _all: true } }),
    prisma.jobCard.groupBy({ by: ['branchId'], where: { ...inB, createdAt: { gte: monthStart } }, _count: { _all: true } }),
    prisma.payment.findMany({ where: { recordedAt: { gte: monthStart }, jobCard: inB }, select: { amount: true, jobCard: { select: { branchId: true } } }, take: 20000 }),
  ]);

  const turn = out30.filter((j) => j.checkedOutAt).map((j) => (j.checkedOutAt!.getTime() - j.createdAt.getTime()) / 3_600_000).sort((a, b) => a - b);
  const median = turn.length ? Math.round(turn[Math.floor(turn.length / 2)]!) : null;

  const w = (key: string, label: string, a: { _count: { _all: number }; _min: Record<string, Date | null> }, href: string): Waiting => ({ key, label, count: a._count._all, oldestHours: hoursSince(Object.values(a._min)[0] ?? null, now), href });
  const waiting = [
    w('estimate_supervisor', 'Estimates waiting for the supervisor', estSup, '/approvals'),
    w('estimate_manager', 'Estimates waiting for final approval', estMgr, '/approvals'),
    ...(storeOn ? [w('prs_hod', 'Parts requests waiting for the supervisor', prsHod, '/workshop/parts-requests'), w('prs_store', 'Parts requests waiting for the Store', prsStore, '/workshop/parts-requests')] : []),
  ];

  const count = (rows: { branchId: string; _count: { _all: number } }[]) => new Map(rows.map((r) => [r.branchId, r._count._all]));
  const jcB = count(jcByBranch), readyB = count(readyByBranch), oJc = count(openedJc);
  const collected = new Map<string, number>();
  for (const p of payJc) { const b = p.jobCard?.branchId; if (b) collected.set(b, (collected.get(b) ?? 0) + num(p.amount)); }

  // Support: the requests within the viewer's reach (counts only); for those who also work it, the same numbers they see there.
  let support: LeadershipPulse['support'] = null;
  if (org) {
    // Within the viewer's reach: a branch-scoped viewer counts only their branches' requests.
    const inReach = typeof reach.branchId === 'string' ? { branchId: { in: branchIds } } : {};
    const openWhere = { organisationId: org, ...inReach, status: { in: ['OPEN' as const, 'WAITING_ON_CUSTOMER' as const, 'ON_HOLD' as const] } };
    const [open, late, unassigned, csat] = await Promise.all([
      prisma.supportTicket.count({ where: openWhere }),
      prisma.supportTicket.count({ where: { ...openWhere, slaBreachedAt: { not: null }, firstResponseAt: null } }),
      prisma.supportTicket.count({ where: { ...openWhere, assignedToId: null } }),
      prisma.supportTicket.aggregate({ where: { organisationId: org, ...inReach, csatScore: { not: null }, updatedAt: { gte: since30 } }, _avg: { csatScore: true }, _count: { csatScore: true } }),
    ]).catch(() => [0, 0, 0, null] as const);
    support = { open: open as number, late: late as number, unassigned: unassigned as number, csat: csat && csat._avg.csatScore !== null ? Math.round(csat._avg.csatScore * 10) / 10 : null, csatResponses: csat ? csat._count.csatScore : 0 };
  }

  return {
    asOf: new Date(),
    scope: typeof reach.branchId === 'string' ? 'branch' : 'organisation',
    workshop: { jobCardsIn: jcIn, ready: jcReady, awaitingParts: parts, awaitingCustomer: customer, turnaroundHours: median, checkedOut30d: out30.length },
    waiting,
    support,
    // One workshop (EDITION.multiBranch off): no branch comparison.
    branches: !EDITION.multiBranch ? [] : branches.map((b) => ({ id: b.id, name: b.name, inWorkshop: jcB.get(b.id) ?? 0, ready: readyB.get(b.id) ?? 0, openedThisMonth: oJc.get(b.id) ?? 0, collectedThisMonth: Math.round(collected.get(b.id) ?? 0) })),
  };
}

export type ItPulse = {
  asOf: Date;
  people: { active: number; switchedOff: number; neverSignedIn: number; signedIn24h: number; failed24h: number; accountsUnderAttack: number };
  errors: { last24h: number; last7d: number; latest: { ref: string; at: Date; message: string; path: string | null }[] };
  access: { roleChanges7d: number; permissionChanges7d: number; deniedAttempts24h: number };
  jobs: { total: number; late: number; names: string[] };
  schema: SchemaVerdict;
  enyo: { ready: boolean; reason: string | null };
  mailboxes: { total: number; problems: number };
};

/** IT's overview: people and sign-ins, errors, access changes, scheduled jobs, database version, Enyo and mailboxes. */
export async function getItPulse(): Promise<ItPulse> {
  // The IT control room's people (the Owner / GMD, the platform account) and those who read the audit trail.
  if (!(await allows('it.control_room.view'))) await authorize('audit.view', undefined, 'getItPulse', 'This overview is for IT and administrators.');
  const [org, viewer] = await Promise.all([myOrganisationId(), getPrincipal()]);
  const o = org ?? '__none__';
  const now = Date.now();
  // The same windows, events and staff scope as the lists these figures open (lib/audit-filters, lib/staff-scope).
  const d1 = rollingSince('24h', now);
  const d7 = rollingSince('7d', now);
  const staff = listedStaffWhere(o, viewer.isSuperAdmin);
  const [active, off, never, signed, failed, failedBy, err24, err7, latest, roles, perms, denied, mailboxes, mailProblems, jobs, schema, enyo] = await Promise.all([
    prisma.user.count({ where: { ...staff, ...staffStatusWhere('active') } }),
    prisma.user.count({ where: { ...staff, ...staffStatusWhere('off') } }),
    prisma.user.count({ where: { ...staff, ...staffStatusWhere('never') } }),
    prisma.auditLog.count({ where: { organisationId: o, action: AUDIT_EVENTS.signed_in.action, createdAt: { gte: d1 } } }),
    prisma.auditLog.count({ where: { organisationId: o, action: AUDIT_EVENTS.sign_in_failed.action, createdAt: { gte: d1 } } }),
    prisma.auditLog.groupBy({ by: ['entityId'], where: { organisationId: o, action: AUDIT_EVENTS.sign_in_failed.action, createdAt: { gte: d1 } }, _count: { _all: true } }),
    prisma.errorEvent.count({ where: { organisationId: o, createdAt: { gte: d1 } } }),
    prisma.errorEvent.count({ where: { organisationId: o, createdAt: { gte: d7 } } }),
    prisma.errorEvent.findMany({ where: { organisationId: o }, orderBy: { createdAt: 'desc' }, take: 5, select: { ref: true, createdAt: true, message: true, path: true } }),
    prisma.auditLog.count({ where: { organisationId: o, action: { in: ['user.role_assigned', 'user.role_removed'] }, createdAt: { gte: d7 } } }),
    prisma.auditLog.count({ where: { organisationId: o, action: { in: ['role.permission_granted', 'role.permission_revoked'] }, createdAt: { gte: d7 } } }),
    prisma.auditLog.count({ where: { organisationId: o, action: AUDIT_EVENTS.access_denied.action, createdAt: { gte: d1 } } }),
    prisma.supportMailbox.count({ where: { organisationId: o } }).catch(() => 0),
    prisma.supportMailbox.count({ where: { organisationId: o, status: { notIn: ['ACTIVE', 'PAUSED'] } } }).catch(() => 0),
    jobStatuses().catch(() => ({ jobs: [] as Awaited<ReturnType<typeof jobStatuses>>['jobs'] })),
    schemaHealth(),
    enyoReady(org, 'staffAssistant').catch(() => ({ ready: false as const, reason: 'unknown' })),
  ]);
  // The same rule as Settings → System health.
  const late = jobs.jobs.filter((j) => jobIsLate(j, now));
  return {
    asOf: new Date(),
    people: { active, switchedOff: off, neverSignedIn: never, signedIn24h: signed, failed24h: failed, accountsUnderAttack: failedBy.filter((r) => r._count._all >= 5).length },
    errors: { last24h: err24, last7d: err7, latest: latest.map((e) => ({ ref: e.ref, at: e.createdAt, message: e.message.slice(0, 140), path: e.path })) },
    access: { roleChanges7d: roles, permissionChanges7d: perms, deniedAttempts24h: denied },
    jobs: { total: jobs.jobs.length, late: late.length, names: late.slice(0, 4).map((j) => j.name) },
    schema,
    enyo: { ready: enyo.ready, reason: enyo.ready ? null : String((enyo as { reason?: unknown }).reason ?? 'off') },
    mailboxes: { total: mailboxes, problems: mailProblems },
  };
}

/** Which overviews the dashboard shows this person. */
export async function overviewsFor(): Promise<{ leadership: boolean; it: boolean }> {
  const p = await getPrincipal();
  // Headquarters only: a branch manager keeps the branch dashboard (no branch-comparison panels).
  const orgWide = (k: 'analytics.business.view' | 'it.control_room.view') => p.isSuperAdmin || scopeFor(p, k) === 'ALL';
  const [audit, users] = await Promise.all([allows('it.control_room.view'), allows('admin.users.manage')]);
  // Revenue, collections and profit are switched off with Money in this edition (lib/edition.ts).
  return { leadership: !isOffPermission('analytics.business.view') && orgWide('analytics.business.view'), it: audit && users && orgWide('it.control_room.view') };
}
