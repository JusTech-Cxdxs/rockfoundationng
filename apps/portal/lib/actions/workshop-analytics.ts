'use server';
import { prisma, type Prisma } from '@ejo/database';
import { authorize, reachWhere } from '@/lib/authz/server';
import { median, reportPeriod, REPORT_PERIODS } from '@/lib/report-period';
import { dateWhere, lagosYmdOf, stageWhere, STAGE_FILTERS, type StageFilter } from '@/lib/job-flow';
import { jobTypeLabel } from '@/lib/workshop/job-types';

/**
 * Workshop Analytics (operations-only edition): the Owner / GMD's figures,
 * and of whoever the Owner gives "Analytics access" to. No money. Every
 * count links to the Job Cards list filtered to exactly those Job Cards
 * (lib/job-flow.ts), so the number and the list always agree.
 */
export type WorkshopAnalytics = {
  period: { key: string; label: string; from: string; to: string };
  periods: { key: string; label: string }[];
  checkedIn: number;
  collected: number;
  comebacks: number;
  readyToInvoice: number;
  stages: { key: StageFilter; label: string; count: number }[];
  /** Median hours, for jobs collected in the period. */
  turnaround: { checkInToWork: number | null; workToReady: number | null; readyToCollected: number | null; checkInToCollected: number | null; jobs: number };
  weeks: { from: string; to: string; label: string; count: number }[];
  byType: { type: string; label: string; count: number }[];
  oldestOpen: { id: string; jobNumber: string; vehicle: string; days: number; status: string }[];
};

const hours = (a: Date | null, b: Date | null) => (a && b && b > a ? (b.getTime() - a.getTime()) / 3_600_000 : null);
const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

export async function getWorkshopAnalytics(periodKey?: string): Promise<WorkshopAnalytics> {
  await authorize('analytics.operations.view', undefined, 'analytics.workshop');
  const reach = (await reachWhere('analytics.operations.view')) as Prisma.JobCardWhereInput;
  const p = reportPeriod(periodKey);
  const from = lagosYmdOf(p.from);
  // reportPeriod's `to` is exclusive; the list's "to" is an inclusive Lagos day.
  const to = lagosYmdOf(new Date(p.to.getTime() - 1));
  const inPeriod = (field: 'checked_in' | 'collected') => dateWhere(field, from, to) as Prisma.JobCardWhereInput;
  const where = (...w: Prisma.JobCardWhereInput[]): Prisma.JobCardWhereInput => ({ AND: [reach, ...w] });

  const [checkedIn, collected, comebacks, readyToInvoice, stageCounts, collectedJobs, byTypeRows, oldest] = await Promise.all([
    prisma.jobCard.count({ where: where(inPeriod('checked_in')) }),
    prisma.jobCard.count({ where: where(inPeriod('collected')) }),
    prisma.jobCard.count({ where: where(inPeriod('checked_in'), { comebackOfId: { not: null } }) }),
    prisma.jobCard.count({ where: where(stageWhere('invoice') as Prisma.JobCardWhereInput) }),
    Promise.all(STAGE_FILTERS.map((s) => prisma.jobCard.count({ where: where(stageWhere(s.key) as Prisma.JobCardWhereInput) }))),
    prisma.jobCard.findMany({
      where: where(inPeriod('collected'), { completedAt: { not: null } }),
      select: { createdAt: true, workStartedAt: true, readyForCollectionAt: true, checkedOutAt: true },
      take: 5000,
    }),
    prisma.jobCard.groupBy({ by: ['jobType'], where: where(inPeriod('checked_in')), _count: { _all: true } }),
    prisma.jobCard.findMany({
      where: where(stageWhere('open') as Prisma.JobCardWhereInput),
      orderBy: { createdAt: 'asc' },
      take: 5,
      select: { id: true, jobNumber: true, createdAt: true, status: true, vehicle: { select: { plateNumber: true, make: true, model: true } } },
    }),
  ]);

  // Check-ins per week, the last eight weeks (Monday to Sunday, Lagos days).
  const today = new Date(`${lagosYmdOf(new Date())}T00:00:00+01:00`);
  // Monday = 0, read at Lagos noon so the day is never off by one.
  const lagosDow = (new Date(`${lagosYmdOf(new Date())}T12:00:00+01:00`).getUTCDay() + 6) % 7;
  const monday = new Date(today.getTime() - lagosDow * 86_400_000);
  const weekStarts = Array.from({ length: 8 }, (_, i) => new Date(monday.getTime() - (7 - i) * 7 * 86_400_000));
  const weeks = await Promise.all(weekStarts.map(async (start) => {
    const a = lagosYmdOf(new Date(start.getTime() + 3_600_000));
    const b = lagosYmdOf(new Date(start.getTime() + 6 * 86_400_000 + 3_600_000));
    const count = await prisma.jobCard.count({ where: where(dateWhere('checked_in', a, b) as Prisma.JobCardWhereInput) });
    const d = new Date(`${a}T12:00:00+01:00`);
    return { from: a, to: b, label: d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', timeZone: 'Africa/Lagos' }), count };
  }));

  const t = {
    checkInToWork: collectedJobs.map((j) => hours(j.createdAt, j.workStartedAt)).filter((x): x is number => x !== null),
    workToReady: collectedJobs.map((j) => hours(j.workStartedAt, j.readyForCollectionAt)).filter((x): x is number => x !== null),
    readyToCollected: collectedJobs.map((j) => hours(j.readyForCollectionAt, j.checkedOutAt)).filter((x): x is number => x !== null),
    checkInToCollected: collectedJobs.map((j) => hours(j.createdAt, j.checkedOutAt)).filter((x): x is number => x !== null),
  };

  return {
    period: { key: p.key, label: p.label, from, to },
    periods: REPORT_PERIODS.map((r) => ({ key: r.key, label: r.label })),
    checkedIn,
    collected,
    comebacks,
    readyToInvoice,
    stages: STAGE_FILTERS.map((s, i) => ({ key: s.key, label: s.label, count: stageCounts[i]! })),
    turnaround: {
      checkInToWork: round1(median(t.checkInToWork)),
      workToReady: round1(median(t.workToReady)),
      readyToCollected: round1(median(t.readyToCollected)),
      checkInToCollected: round1(median(t.checkInToCollected)),
      jobs: collectedJobs.length,
    },
    weeks,
    byType: byTypeRows
      .map((r) => ({ type: r.jobType as string, label: jobTypeLabel(r.jobType as string), count: r._count._all }))
      .sort((a, b) => b.count - a.count),
    oldestOpen: oldest.map((o) => ({
      id: o.id,
      jobNumber: o.jobNumber,
      vehicle: o.vehicle.plateNumber || [o.vehicle.make, o.vehicle.model].filter(Boolean).join(' ') || 'Vehicle',
      days: Math.max(0, Math.floor((Date.now() - o.createdAt.getTime()) / 86_400_000)),
      status: o.status,
    })),
  };
}
