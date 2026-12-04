import { formatTime, formatWeekdayDate } from '@/lib/utils/format-date';
import { guardAnyPage, guardRoute } from '@/lib/authz/server';
import { listAppointments } from '@/lib/actions/scheduling';
import { LoadingLink } from '@/components/LoadingLink';
import { ScheduleNav } from '@/components/ScheduleNav';
import { SecurityTable } from '@/components/SecurityTable';
import { pluralize } from '@/lib/utils/pluralize';
import { LiveSearchInput } from '@/components/LiveSearchInput';
import { PageHeader } from '@/components/ui';

const TABS: [string, string][] = [['upcoming', 'Upcoming'], ['today', 'Today'], ['awaiting', 'Awaiting outcome'], ['completed', 'Completed'], ['no_show', 'No-show'], ['cancelled', 'Cancelled'], ['all', 'All']];
const STATUS: Record<string, [string, string]> = {
  SCHEDULED: ['Scheduled', 'bg-[var(--ejo-info)]/15 text-[var(--ejo-info)]'],
  COMPLETED: ['Completed', 'bg-[var(--ejo-success)]/15 text-[var(--ejo-success)]'],
  CANCELLED: ['Cancelled', 'bg-[var(--ejo-text-muted)]/10 text-[var(--ejo-text-muted)]'],
  NO_SHOW: ['No-show', 'bg-[var(--ejo-warning)]/15 text-[var(--ejo-warning-text)]'],
};
const when = (a: Date, b: Date) => `${formatWeekdayDate(new Date(a), 'short')}, ${formatTime(new Date(a))} – ${formatTime(new Date(b))}`;

/** What the Scheduling figures open that is not a tab. */
const FIGURE_LABEL: Record<string, string> = { in_progress: 'In progress now', this_week: 'This week', next_7_days: 'Next 7 days', with_customer_today: 'With a customer today' };

export default async function AppointmentsRegisterPage({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; period?: string }> }) {
  await guardRoute('/schedule/appointments');
  // Calendars are for people who keep one (an appointment itself stays open to the people in it).
  await guardAnyPage(['schedule.view', 'schedule.manage'], '/schedule');
  const { q, show, period: rawPeriod } = await searchParams;
  const { tab, counts, rows, period } = await listAppointments(q, show, rawPeriod);
  const href = (k: string, keepPeriod = true) => `/schedule/appointments?show=${k}${q ? `&q=${encodeURIComponent(q)}` : ''}${keepPeriod && period ? `&period=${period}` : ''}`;
  return (
    <div className="p-4 sm:p-8">
      <PageHeader
        icon="list"
        title="Appointments"
        description={<>Every appointment on the calendars you can see. Search by MTG number, title, host, room, place, customer or number plate.</>}
      />
      <ScheduleNav active="/schedule/appointments" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {TABS.map(([k, l]) => (
          <LoadingLink key={k} href={href(k)} className={`rounded-full px-3 py-1 text-xs font-medium ${tab === k ? 'bg-[var(--ejo-primary)] text-white' : 'border border-[var(--ejo-border)] text-[var(--ejo-text)]'}`}>{l} ({counts[k as keyof typeof counts]})</LoadingLink>
        ))}
        <form className="flex w-full gap-2 sm:ml-auto sm:w-auto">
          <input type="hidden" name="show" value={tab} />
          {period ? <input type="hidden" name="period" value={period} /> : null}
          <LiveSearchInput name="q" defaultValue={q ?? ''} placeholder="Search MTG, title, host, room, customer, plate…" className="w-full rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] px-3 py-1.5 text-sm text-[var(--ejo-text)] sm:w-72" />
        </form>
      </div>
      <p className="mb-2 text-xs text-[var(--ejo-text-muted)]">
        {pluralize(rows.length, 'appointment')}
        {FIGURE_LABEL[tab] ? ` · ${FIGURE_LABEL[tab]!.toLowerCase()}` : ''}
        {period ? ' · started in the last 90 days' : ''}
        {period || FIGURE_LABEL[tab] ? <> · <LoadingLink href={href(FIGURE_LABEL[tab] ? 'upcoming' : tab, false)} className="text-[var(--ejo-primary)] hover:underline">show all</LoadingLink></> : null}
      </p>
      <SecurityTable headers={['Number', 'When', 'Title', 'Host', 'Where', 'About', 'Status']} widths={['13%', '22%', '20%', '13%', '13%', '10%', '9%']} empty={rows.length ? null : q ? 'Nothing matches.' : 'No appointments here.'}>
        {rows.map((a) => (
          <tr key={a.id}>
            <td><LoadingLink href={`/schedule/${a.id}`} className="text-xs font-medium text-[var(--ejo-primary)] hover:underline">{a.number}</LoadingLink></td>
            <td className="text-xs">{when(a.startsAt, a.endsAt)}</td>
            <td>{a.title}</td>
            <td className="text-xs">{a.owner.fullName}{a.createdBy.fullName !== a.owner.fullName ? <span className="block text-[var(--ejo-text-muted)]">booked by {a.createdBy.fullName}</span> : null}</td>
            <td className="text-xs">{a.room?.name ?? a.location ?? '—'}</td>
            <td className="text-xs">{a.customer ? <>{a.customer.fullName}{a.vehicle?.plateNumber ? <span className="block text-[var(--ejo-text-muted)]">{a.vehicle.plateNumber}</span> : null}</> : '—'}</td>
            <td><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS[a.status]![1]}`}>{STATUS[a.status]![0]}</span></td>
          </tr>
        ))}
      </SecurityTable>
    </div>
  );
}
