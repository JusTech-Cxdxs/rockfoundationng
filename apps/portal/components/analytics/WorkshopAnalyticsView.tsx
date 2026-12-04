import { LoadingLink } from '@/components/LoadingLink';
import { PageHeader, StatTile, BarRow, PeriodPills, SectionCard } from '@/components/ui';
import type { WorkshopAnalytics } from '@/lib/actions/workshop-analytics';

const time = (h: number | null) => (h === null ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round((h / 24) * 10) / 10} days`);
const STATUS: Record<string, string> = {
  CHECKED_IN: 'Checked in', AWAITING_CUSTOMER_APPROVAL: 'Checked in', AWAITING_PARTS: 'Parts needed', IN_PROGRESS: 'Work in progress',
  QUALITY_CHECK: 'Work in progress', COMPLETED: 'Work in progress', READY_FOR_COLLECTION: 'Ready for collection',
};

/**
 * Workshop Analytics: jobs checked in and collected, where vehicles are now,
 * how long each part of the job takes and what kinds of work come in. Every
 * count opens the Job Cards list filtered to exactly those Job Cards.
 */
export function WorkshopAnalyticsView({ a }: { a: WorkshopAnalytics }) {
  const list = (q: Record<string, string>) => `/workshop/job-cards?${new URLSearchParams(q).toString()}`;
  const period = { from: a.period.from, to: a.period.to };
  const maxWeek = Math.max(1, ...a.weeks.map((w) => w.count));
  const maxType = Math.max(1, ...a.byType.map((t) => t.count));
  return (
    <div className="w-full max-w-7xl p-4 sm:p-8" data-testid="workshop-analytics">
      <PageHeader hero icon="chart" eyebrow="Analytics" title="Workshop analytics" description={`${a.period.label} · jobs, turnaround and where vehicles wait. Finance is kept in QuickBooks.`} />
      <nav aria-label="Period" className="mb-5 flex flex-wrap gap-2">
        <PeriodPills periods={a.periods.map((p) => [p.key, p.label] as [string, string])} active={a.period.key} hrefFor={(k) => `/analytics?period=${k}`} />
      </nav>

      <section aria-label="This period" className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon="clipboard" label="Checked in" value={a.checkedIn} href={list({ date: 'checked_in', ...period })} />
        <StatTile icon="check-circle" label="Collected and closed" value={a.collected} href={list({ date: 'collected', ...period })} />
        <StatTile icon="refund" label="Comebacks" value={a.comebacks} href={list({ date: 'checked_in', ...period, comebacks: '1' })} tone={a.comebacks ? 'warning' : 'brand'} />
        <StatTile icon="receipt" label="Ready to invoice (now)" value={a.readyToInvoice} href="/workshop/ready-to-invoice" />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Where the vehicles are now" icon="wrench">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {a.stages.map((s) => (
              <li key={s.key}><StatTile icon="clipboard" label={s.label} value={s.count} href={list({ stage: s.key })} /></li>
            ))}
          </ul>
        </SectionCard>

        <SectionCard title={`How long it takes (${a.turnaround.jobs} ${a.turnaround.jobs === 1 ? 'job' : 'jobs'} collected)`} icon="clock">
          <p className="mb-3 text-xs text-[var(--ejo-text-muted)]">The middle value (median) for the jobs collected in this period.</p>
          <div className="grid grid-cols-2 gap-3">
            <StatTile icon="clock" label="Check in to work started" value={time(a.turnaround.checkInToWork)} />
            <StatTile icon="clock" label="Work started to ready" value={time(a.turnaround.workToReady)} />
            <StatTile icon="clock" label="Ready to collected" value={time(a.turnaround.readyToCollected)} />
            <StatTile icon="clock" label="Check in to collected" value={time(a.turnaround.checkInToCollected)} />
          </div>
        </SectionCard>

        <SectionCard title="Check-ins per week" icon="chart">
          <ul className="space-y-2">
            {a.weeks.map((w) => (
              <li key={w.from}>
                <LoadingLink href={list({ date: 'checked_in', from: w.from, to: w.to })} className="block rounded-[var(--ejo-radius-md)] px-1 py-1 hover:bg-[var(--ejo-bg)]">
                  <BarRow label={`Week of ${w.label}`} value={w.count} max={maxWeek} note={<span className="font-semibold text-[var(--ejo-primary)]">{w.count}</span>} />
                </LoadingLink>
              </li>
            ))}
          </ul>
        </SectionCard>

        <SectionCard title="Kinds of work checked in" icon="tag">
          {a.byType.length ? (
            <ul className="space-y-2">
              {a.byType.map((t) => <li key={t.type}><BarRow label={t.label} value={t.count} max={maxType} note={t.count} /></li>)}
            </ul>
          ) : <p className="text-sm text-[var(--ejo-text-muted)]">Nothing checked in in this period.</p>}
        </SectionCard>

        <SectionCard title="Waiting longest" icon="alert" className="lg:col-span-2">
          {a.oldestOpen.length ? (
            <ul className="divide-y divide-[var(--ejo-border)] text-sm">
              {a.oldestOpen.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <LoadingLink href={`/workshop/job-cards/${o.id}`} className="font-mono font-semibold text-[var(--ejo-primary)] hover:underline">{o.jobNumber}</LoadingLink>
                  <span className="text-[var(--ejo-text-muted)]">{o.vehicle} · {STATUS[o.status] ?? o.status}</span>
                  <span className="font-medium text-[var(--ejo-text)]">{o.days} {o.days === 1 ? 'day' : 'days'} in the workshop</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-[var(--ejo-text-muted)]">No vehicles in the workshop.</p>}
        </SectionCard>
      </div>
    </div>
  );
}
