import { LoadingLink } from '@/components/LoadingLink';
import { SubmitButton } from '@/components/SubmitButton';
import { Icon } from '@/components/ui';
import { flowTimeline, currentStep, type TimelineJob, type StepState } from '@/lib/job-flow';
import { runJobFlowStepFormAction, setJobPeopleFormAction } from '@/lib/actions/workshop-form-handlers';
import { skipVehicleInspectionFormAction } from '@/lib/actions/vehicle-inspection-form-handlers';
import { formatDateTime } from '@/lib/utils/format-date';

export type JobFlowPerson = { id: string; fullName: string; employeeId: string | null; department: string | null; hasLogin: boolean };

export type JobFlowPanelProps = {
  job: TimelineJob & { id: string; status: string; inspectionStartedOrDone: boolean; partsCount: number; collectedByName: string | null; checkedOutAt: Date | null; quickbooksInvoiceNo: string | null };
  /** Front Desk or the Owner: may take, approve or skip any step. */
  mayCover: boolean;
  /** This viewer is the job's supervisor / technician. */
  isSupervisor: boolean;
  isTechnician: boolean;
  /**
   * Steps done for someone else with a login: whose ("the Technician (Name)",
   * shown in the reason's label), or null when no reason is asked. `work`: the
   * day-to-day step (start, wait for parts, carry on); `technician`: the
   * technician's "work done" that Ready for collection passes through;
   * `signOff`: the supervisor's sign-off.
   */
  behalf: { work: string | null; technician: string | null; signOff: string | null };
  /** The people written on the job (workshop staff, lib/workshop/job-people.ts), and who may change them. */
  people: { supervisorId: string | null; technicianId: string | null; supervisors: JobFlowPerson[]; technicians: JobFlowPerson[] } | null;
  /** Where the parts-needed list is on the page (null: this person does not see it). */
  partsHref?: string | null;
  /** Accounts and the Owner/GMD: the sentences about Accounts' QuickBooks invoice number. Nobody else reads invoice talk. */
  invoiceNotes?: boolean;
  status?: string;
};

const DOT: Record<StepState, string> = {
  done: 'bg-[var(--ejo-success)] text-white border-[var(--ejo-success)]',
  skipped: 'bg-[var(--ejo-bg)] text-[var(--ejo-text-muted)] border-[var(--ejo-border)] border-dashed',
  current: 'bg-[var(--ejo-primary)] text-white border-[var(--ejo-primary)] ring-4 ring-[var(--ejo-primary)]/15',
  todo: 'bg-[var(--ejo-surface)] text-[var(--ejo-text-muted)] border-[var(--ejo-border)]',
};

const FLASH: Record<string, string> = {
  flow_start_work: 'Work started. The customer has been told.',
  flow_wait_parts: 'Marked as waiting for parts.',
  flow_resume_work: 'Parts arrived: the work carries on. The customer has been told.',
  flow_work_done: 'Work done: waiting for the final checks.',
  flow_ready: 'Ready for collection. The customer has been told.',
  flow_collected: 'Collected and closed. The gate and the customer have been told.',
  flow_inspection_skipped: 'Inspection skipped. The reason is in the job history.',
  people_saved: 'Supervisor and technician saved on the Job Card.',
};

const field = 'w-full min-w-0 rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] px-3 py-2 text-sm text-[var(--ejo-text)]';
const primary = 'ejo-press rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:brightness-110';
const secondary = 'rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-surface)] px-4 py-2 text-sm font-medium text-[var(--ejo-text)] hover:bg-[var(--ejo-bg)]';

function Hidden({ jobCardId, action }: { jobCardId: string; action: string }) {
  return (<><input type="hidden" name="jobCardId" value={jobCardId} /><input type="hidden" name="flowAction" value={action} /></>);
}

function Reason({ whose, id, name = 'reason', testId = 'flow-reason' }: { whose: string | null; id: string; name?: string; testId?: string }) {
  if (!whose) return null;
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]">Reason: you are doing this for {whose}</label>
      <input id={id} name={name} required minLength={3} maxLength={300} placeholder="e.g. they are on another job" className={field} data-testid={testId} />
    </div>
  );
}

/**
 * The short job flow at the top of the Job Card (operations-only edition):
 * where the job is, and the next step in one tap. Front Desk (or the Owner)
 * may take, approve or skip any step; a step that is someone else's (a
 * supervisor or technician with a login) asks for a short reason, recorded in
 * the job history. Nobody else needs to sign in.
 */
export function JobFlowPanel(p: JobFlowPanelProps) {
  const { job } = p;
  const steps = flowTimeline(job, { invoiceNumber: Boolean(p.invoiceNotes) });
  const now = currentStep(job);
  const S = job.status;
  const closed = S === 'CLOSED' || S === 'CHECKED_OUT';
  const cancelled = S === 'CANCELLED';
  const works = p.mayCover || p.isSupervisor || p.isTechnician;
  const signs = p.mayCover || p.isSupervisor;
  const flash = p.status ? FLASH[p.status] : undefined;

  // The one action for the step the job is at: shown under that step on the timeline.
  const actions = (
    <>
        {/* Inspection: done on its own page, or skipped here with a reason. */}
        {now === 'inspection' && works ? (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <LoadingLink href={`/workshop/job-cards/${job.id}/inspection`} className={`${primary} text-center`} data-testid="flow-inspect">{p.job.inspectionStartedOrDone ? 'Carry on with the inspection' : 'Do the inspection'}</LoadingLink>
            {!p.job.inspectionStartedOrDone ? (
              <form action={skipVehicleInspectionFormAction} className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-end" data-testid="flow-skip-inspection">
                <input type="hidden" name="jobCardId" value={job.id} /><input type="hidden" name="back" value="job" />
                <div className="min-w-0 flex-1">
                  <label htmlFor="skip-reason" className="mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]">Or skip it, with a reason</label>
                  <input id="skip-reason" name="reason" required minLength={3} maxLength={300} placeholder="e.g. car wash only" className={field} />
                </div>
                <SubmitButton label="Skip inspection" pendingLabel="Skipping…" className={secondary} />
              </form>
            ) : null}
          </div>
        ) : null}

        {/* Parts needed, then start the work (or carry on once the parts arrive). */}
        {now === 'parts' && works ? (
          <form action={runJobFlowStepFormAction} className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <Hidden jobCardId={job.id} action={S === 'AWAITING_PARTS' ? 'resume_work' : 'start_work'} />
            {p.partsHref ? <a href={p.partsHref} className={`${secondary} text-center`} data-testid="flow-parts-link">{p.job.partsCount ? `Parts needed (${p.job.partsCount})` : 'List the parts needed'}</a> : null}
            <Reason whose={p.behalf.work} id="flow-reason-start" />
            <SubmitButton label={S === 'AWAITING_PARTS' ? 'Parts arrived: carry on with the work' : 'Start the work'} pendingLabel="Saving…" className={primary} />
          </form>
        ) : null}

        {/* Work in progress: waiting for parts, work done (technician), ready for collection. */}
        {now === 'work' ? (
          <div className="mt-4 space-y-3">
            {S === 'IN_PROGRESS' && works ? (
              <form action={runJobFlowStepFormAction} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
                <Hidden jobCardId={job.id} action="wait_parts" />
                <Reason whose={p.behalf.work} id="flow-reason-parts" />
                <SubmitButton label="Waiting for parts" pendingLabel="Saving…" className={secondary} />
              </form>
            ) : null}
            {S === 'IN_PROGRESS' && p.isTechnician && !signs ? (
              <form action={runJobFlowStepFormAction} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <Hidden jobCardId={job.id} action="work_done" />
                <SubmitButton label="Work done: ready for the final checks" pendingLabel="Saving…" className={primary} />
              </form>
            ) : null}
            {signs ? (
              <form action={runJobFlowStepFormAction} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
                <Hidden jobCardId={job.id} action="ready" />
                {/* From work in progress, Ready also records the technician's "work done": their reason too. */}
                {S === 'IN_PROGRESS' ? <Reason whose={p.behalf.technician} id="flow-reason-ready-technician" name="technicianReason" testId="flow-reason-technician" /> : null}
                <Reason whose={p.behalf.signOff} id="flow-reason-ready" />
                <SubmitButton label="Ready for collection" pendingLabel="Saving…" className={primary} />
              </form>
            ) : null}
          </div>
        ) : null}

        {/* Ready: Accounts puts the QuickBooks invoice number; the desk records the collection. */}
        {(now === 'invoice' || (now === 'closed' && S === 'READY_FOR_COLLECTION')) ? (
          <div className="mt-4 space-y-3">
            {now === 'invoice' ? <p className="text-sm text-[var(--ejo-text-muted)]">{p.invoiceNotes ? 'Ready for collection. Waiting for Accounts to put the QuickBooks invoice number on the Job Card (it is on their Ready to invoice list).' : 'Ready for collection.'}</p> : null}
            {p.mayCover ? (
              <form action={runJobFlowStepFormAction} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end" data-testid="flow-collect">
                <Hidden jobCardId={job.id} action="collected" />
                <div className="min-w-0 flex-1">
                  <label htmlFor="flow-collected-by" className="mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]">Collected by (name)</label>
                  <input id="flow-collected-by" name="collectedBy" required maxLength={120} placeholder="Who is taking the vehicle" className={field} />
                </div>
                {!job.quickbooksInvoiceNo ? (
                  <div className="min-w-0 flex-1">
                    <label htmlFor="flow-reason-collect" className="mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]">Reason: Accounts has not finished this job in QuickBooks yet, so you are doing this for Accounts</label>
                    <input id="flow-reason-collect" name="reason" required minLength={3} maxLength={300} placeholder="e.g. the customer sent a driver to collect it" className={field} data-testid="flow-reason" />
                  </div>
                ) : null}
                <SubmitButton label="Collected and closed" pendingLabel="Saving…" className={primary} />
              </form>
            ) : null}
          </div>
        ) : null}

    </>
  );

  return (
    <section id="job-flow" aria-label="Job flow" className="mb-6 rounded-[var(--ejo-radius-lg)] border border-[var(--ejo-border)] bg-[var(--ejo-surface)] p-4 sm:p-5" data-testid="job-flow" data-step={now ?? 'cancelled'}>
      {flash ? <p role="status" className="mb-4 rounded-[var(--ejo-radius-md)] bg-[var(--ejo-success)]/10 px-3 py-2 text-sm font-medium text-[var(--ejo-success)]">{flash}</p> : null}
      {cancelled ? <p className="mb-4 text-sm text-[var(--ejo-text-muted)]">This job was cancelled.</p> : null}
      <ol className="relative" data-testid="flow-timeline">
        {steps.map((s, i) => {
          const last = i === steps.length - 1;
          const here = s.key === now && !cancelled;
          return (
            <li key={s.key} className="relative flex gap-3 pb-4 last:pb-0" data-testid="flow-step" data-key={s.key} data-state={s.state}>
              {!last ? <span className={`absolute left-[13px] top-7 bottom-0 w-0.5 ${s.state === 'done' || s.state === 'skipped' ? 'bg-[var(--ejo-success)]/40' : 'bg-[var(--ejo-border)]'}`} aria-hidden="true" /> : null}
              <span className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${DOT[s.state]}`} aria-hidden="true">
                {s.state === 'done' ? <Icon name="check" size={14} /> : s.state === 'skipped' ? '–' : i + 1}
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className={`text-sm ${here ? 'font-semibold text-[var(--ejo-text)]' : s.state === 'todo' ? 'text-[var(--ejo-text-muted)]' : 'font-medium text-[var(--ejo-text)]'}`}>
                    {s.label}
                    <span className="sr-only">: {s.state === 'done' ? 'done' : s.state === 'skipped' ? 'skipped' : s.state === 'current' ? 'now' : 'to come'}</span>
                    {here && s.state === 'current' ? <span className="ml-2 rounded-full bg-[var(--ejo-primary)]/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--ejo-primary)]" aria-hidden="true">Now</span> : null}
                    {s.state === 'skipped' ? <span className="ml-2 text-[11px] text-[var(--ejo-text-muted)]" aria-hidden="true">Skipped</span> : null}
                  </span>
                  {s.at ? <time dateTime={new Date(s.at).toISOString()} className="text-xs tabular-nums text-[var(--ejo-text-muted)]" data-testid="flow-step-at">{formatDateTime(new Date(s.at))}</time> : null}
                </div>
                {s.detail ? <p className="mt-0.5 text-xs text-[var(--ejo-text-muted)] [overflow-wrap:anywhere]" data-testid={s.key === 'closed' && closed ? 'flow-closed' : 'flow-step-detail'}>{s.detail}{s.key === 'closed' && closed && !job.quickbooksInvoiceNo && p.invoiceNotes ? '. Still on Accounts’ Ready to invoice list (no QuickBooks invoice number yet).' : ''}</p> : null}
                {here ? actions : null}
              </div>
            </li>
          );
        })}
      </ol>

      {/* Supervisor and technician: optional, picked from the staff list (no login needed), as on the paper job card.
          One line says who is on the job; "Change" opens the pickers (search by name). */}
      {p.people && !closed && !cancelled ? (() => {
        const people = p.people;
        const nameOf = (id: string | null, list: JobFlowPerson[]) => (id ? list.find((c) => c.id === id)?.fullName ?? null : null);
        const supervisor = nameOf(people.supervisorId, people.supervisors);
        const technician = nameOf(people.technicianId, people.technicians);
        const nobody = !supervisor && !technician;
        return (
          <details id="job-people" className="group mt-4 scroll-mt-24 border-t border-[var(--ejo-border)] pt-3" data-testid="job-people">
            <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 text-[var(--ejo-text)]" data-testid="people-line">
                <span className="font-semibold">Supervisor:</span> {supervisor ?? <span className="text-[var(--ejo-text-muted)]">not set</span>}
                <span className="mx-2 text-[var(--ejo-text-muted)]" aria-hidden>·</span>
                <span className="font-semibold">Technician:</span> {technician ?? <span className="text-[var(--ejo-text-muted)]">not set</span>}
              </span>
              <span className="shrink-0 font-medium text-[var(--ejo-primary)] hover:underline" data-testid="people-change">
                <span className="group-open:hidden">{nobody ? 'Choose' : 'Change'}</span>
                <span className="hidden group-open:inline">Close</span>
              </span>
            </summary>
            <form action={setJobPeopleFormAction} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <input type="hidden" name="jobCardId" value={job.id} />
              {(['supervisorId', 'technicianId'] as const).map((name) => (
                <div key={name} className="min-w-0">
                  <label htmlFor={`people-${name}`} className="mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]">{name === 'supervisorId' ? 'Supervisor' : 'Technician'}</label>
                  <select data-search="person" id={`people-${name}`} name={name} defaultValue={(name === 'supervisorId' ? people.supervisorId : people.technicianId) ?? ''} className={field}>
                    <option value="">Nobody</option>
                    {(name === 'supervisorId' ? people.supervisors : people.technicians).map((c) => (
                      <option key={c.id} value={c.id}>{c.fullName}{c.employeeId ? ` · ${c.employeeId}` : ''}{c.department ? ` · ${c.department}` : ''}{c.hasLogin ? '' : ' (no login)'}</option>
                    ))}
                  </select>
                </div>
              ))}
              <SubmitButton label="Save" pendingLabel="Saving…" className={secondary} />
            </form>
            <p className="mt-2 text-xs text-[var(--ejo-text-muted)] group-open:block hidden">Both are optional. Their names go on the Job Card. Nobody needs to sign in: the desk can take their steps, with a short reason when they have a login.</p>
          </details>
        );
      })() : null}
    </section>
  );
}
