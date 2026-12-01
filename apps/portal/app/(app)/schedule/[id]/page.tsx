import { notFound } from 'next/navigation';
import { getAppointment, getAppointmentHistory, getSchedulingAccess } from '@/lib/actions/scheduling';
import { appointmentActionFormAction } from '@/lib/actions/scheduling-form-handlers';
import { allows } from '@/lib/authz/server';
import { LoadingLink } from '@/components/LoadingLink';
import { ScheduleNav } from '@/components/ScheduleNav';
import { SecurityHistory } from '@/components/SecurityHistory';
import { FormFeedbackBanner } from '@/components/FormFeedbackBanner';
import { FormPendingOverlay } from '@/components/FormPendingOverlay';
import { SubmitButton } from '@/components/SubmitButton';
import { formatDateTime } from '@/lib/utils/format-date';
import { BackLink, PageTitle } from '@/components/ui';

const DONE: Record<string, string> = {
  created: 'Appointment booked. The host and the colleagues taking part have been emailed.',
  changed: 'Appointment changed. Everyone involved has been emailed.',
  cancel: 'Appointment cancelled. Everyone involved has been emailed.',
  complete: 'Marked as completed.',
  no_show: 'Marked as a no-show.',
};
const STATUS: Record<string, string> = { SCHEDULED: 'Scheduled', COMPLETED: 'Completed', CANCELLED: 'Cancelled', NO_SHOW: 'No-show' };

export default async function AppointmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ status?: string; error?: string }> }) {
  const { id } = await params;
  const { status, error } = await searchParams;
  const [a, history, access, canCustomer, canVehicle] = await Promise.all([getAppointment(id), getAppointmentHistory(id), getSchedulingAccess(), allows('crm.view'), allows('workshop.view')]);
  if (!a) notFound();
  const canManage = access.isAdmin || a.ownerId === access.userId || access.owners.some((o) => o.id === a.ownerId);
  const started = new Date(a.startsAt).getTime() <= Date.now();
  const t = (d: Date) => new Date(d).toLocaleTimeString('en-NG', { timeZone: 'Africa/Lagos', hour: 'numeric', hourCycle: 'h12', minute: '2-digit' });
  const input = 'rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] px-3 py-2 text-sm text-[var(--ejo-text)]';
  const btn = 'rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-2 text-sm font-medium text-white hover:opacity-90';
  const line = 'rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] px-4 py-2 text-sm font-medium text-[var(--ejo-text)] hover:bg-[var(--ejo-bg)]';
  const Hidden = ({ action }: { action: string }) => (<><FormPendingOverlay /><input type="hidden" name="appointmentId" value={a.id} /><input type="hidden" name="action" value={action} /></>);
  const Row = ({ k, val }: { k: string; val: string | null | undefined }) => (val ? <div className="flex justify-between gap-3 py-1 text-sm"><dt className="text-[var(--ejo-text-muted)]">{k}</dt><dd className="text-right text-[var(--ejo-text)]">{val}</dd></div> : null);
  return (
    <div className="p-4 sm:p-8">
      <BackLink href="/schedule/appointments" label="Back to Appointments" className="mb-4" />
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <PageTitle icon="calendar">{a.title}</PageTitle>
          <p className="mt-1 text-sm text-[var(--ejo-text-muted)]">{a.number} · {new Date(a.startsAt).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}, {t(a.startsAt)} – {t(a.endsAt)}</p>
        </div>
        <span className="rounded-full bg-[var(--ejo-info)]/15 px-3 py-1 text-sm font-medium text-[var(--ejo-info)]">{STATUS[a.status]}</span>
      </div>
      <ScheduleNav active="/schedule/appointments" />
      {status && DONE[status] ? <div className="mb-6 max-w-2xl"><FormFeedbackBanner kind="success" message={DONE[status]!} /></div> : null}
      {error ? <div className="mb-6 max-w-2xl"><FormFeedbackBanner kind="error" message={error} /></div> : null}
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <dl className="rounded-[var(--ejo-radius-lg)] border border-[var(--ejo-border)] bg-[var(--ejo-surface)] p-4 sm:p-6">
          <Row k="Host (calendar)" val={a.owner.fullName} />
          <Row k="Booked by" val={a.createdBy.fullName} />
          <Row k="Where" val={a.room ? `${a.room.name}${a.room.location ? ` · ${a.room.location}` : ''}` : a.location} />
          {a.customer ? (
            <div className="flex justify-between gap-3 py-1 text-sm">
              <dt className="text-[var(--ejo-text-muted)]">About</dt>
              <dd className="text-right text-[var(--ejo-text)]">
                {canCustomer ? <LoadingLink href={`/crm/customers/${a.customer.id}`} className="text-[var(--ejo-primary)] hover:underline">{a.customer.fullName}</LoadingLink> : a.customer.fullName}
                {a.customer.phone ? <span className="block text-xs text-[var(--ejo-text-muted)]">{a.customer.phone}</span> : null}
                {a.vehicle ? (canVehicle ? <LoadingLink href={`/workshop/vehicles/${a.vehicle.id}/edit`} className="block text-xs text-[var(--ejo-primary)] hover:underline">{[a.vehicle.year, a.vehicle.make, a.vehicle.model].filter(Boolean).join(' ')}{a.vehicle.plateNumber ? ` — ${a.vehicle.plateNumber}` : ''}</LoadingLink> : <span className="block text-xs">{a.vehicle.plateNumber}</span>) : null}
              </dd>
            </div>
          ) : null}
          <Row k="Agenda" val={a.agenda} />
          <Row k="Staff taking part" val={a.participants.map((p) => p.user.fullName).join(', ') || null} />
          <Row k="Cancelled because" val={a.cancelReason} />
          <Row k="Completed" val={a.completedAt ? formatDateTime(a.completedAt) : null} />
        </dl>
        <div className="h-fit space-y-3 rounded-[var(--ejo-radius-lg)] border border-[var(--ejo-border)] bg-[var(--ejo-surface)] p-4 sm:p-6">
          <h2 className="text-sm font-semibold text-[var(--ejo-text)]">Actions</h2>
          {a.status !== 'SCHEDULED' ? <p className="text-sm text-[var(--ejo-text-muted)]">This appointment is closed.</p> : !canManage ? <p className="text-sm text-[var(--ejo-text-muted)]">You are taking part in this appointment.</p> : (
            <>
              <LoadingLink href={`/schedule/${a.id}/edit`} className={`inline-block ${line}`}>Change</LoadingLink>
              {started ? (
                <div className="flex flex-wrap gap-2">
                  <form action={appointmentActionFormAction}><Hidden action="complete" /><SubmitButton label="Mark completed" pendingLabel="Saving…" className={btn} /></form>
                  <form action={appointmentActionFormAction}><Hidden action="no_show" /><SubmitButton label="Mark no-show" pendingLabel="Saving…" className={line} /></form>
                </div>
              ) : null}
              <form action={appointmentActionFormAction} className="flex flex-wrap gap-2 border-t border-[var(--ejo-border)] pt-3"><Hidden action="cancel" /><input name="reason" required placeholder="Reason for cancelling" className={`${input} min-w-0 flex-1`} /><SubmitButton label="Cancel appointment" pendingLabel="Saving…" className="text-sm font-medium text-[var(--ejo-error)] hover:underline" /></form>
            </>
          )}
        </div>
      </div>
      <SecurityHistory history={history} />
    </div>
  );
}
