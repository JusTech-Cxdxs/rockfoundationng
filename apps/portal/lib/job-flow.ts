/**
 * The short job flow (operations-only edition), as on the paper job card:
 *
 *   Check in → Inspection (optional: done, or skipped with a reason) →
 *   Parts needed → Work in progress → Ready for collection →
 *   Ready to invoice (Accounts puts the QuickBooks invoice number) →
 *   Collected and closed.
 *
 * It sits on the Job Card's existing statuses (nothing is renamed or
 * removed): Check in, Inspection and Parts needed are CHECKED_IN (or
 * AWAITING_CUSTOMER_APPROVAL, or AWAITING_PARTS while work waits for a part);
 * Work in progress is IN_PROGRESS, QUALITY_CHECK or COMPLETED; then
 * READY_FOR_COLLECTION; Collected and closed is CLOSED / CHECKED_OUT.
 *
 * Pure: the stepper on the Job Card, the stage filters on the Job Cards
 * list, the counts on the dashboard and Workshop Analytics all read it, so
 * a count always equals the list it opens.
 */

/** Operations only: check-in approves the job itself (no approval step). Not a supervisor's decision. */
export const DESK_APPROVAL_NOTE = 'Checked in at the desk (no approval step).';

export const FLOW_STEPS = [
  { key: 'check_in', label: 'Check in' },
  { key: 'inspection', label: 'Inspection' },
  { key: 'parts', label: 'Parts needed' },
  { key: 'work', label: 'Work in progress' },
  { key: 'ready', label: 'Ready for collection' },
  { key: 'invoice', label: 'Ready to invoice' },
  { key: 'closed', label: 'Collected and closed' },
] as const;
export type FlowStepKey = (typeof FLOW_STEPS)[number]['key'];
export type StepState = 'done' | 'skipped' | 'current' | 'todo';

export const BEFORE_WORK = ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL'] as const;
export const AT_WORK = ['IN_PROGRESS', 'QUALITY_CHECK', 'COMPLETED'] as const;
export const FINISHED = ['CLOSED', 'CHECKED_OUT'] as const;
/** Still in the workshop's hands (not collected, not cancelled). */
export const OPEN_STATUSES = ['CHECKED_IN', 'AWAITING_CUSTOMER_APPROVAL', 'IN_PROGRESS', 'AWAITING_PARTS', 'QUALITY_CHECK', 'COMPLETED', 'READY_FOR_COLLECTION'] as const;
/** Work finished: ready for Accounts to invoice in QuickBooks (lib/job-card-ops-core.ts READY_TO_INVOICE_STATUSES). */
export const INVOICE_STATUSES = ['COMPLETED', 'READY_FOR_COLLECTION', 'CLOSED', 'CHECKED_OUT'] as const;

export type FlowJob = {
  status: string;
  inspection?: { status: string } | null;
  quickbooksInvoiceNo?: string | null;
  completedAt?: Date | string | null;
};

const has = (list: readonly string[], s: string) => list.includes(s);

/** Inspection finished one way or the other. */
export function inspectionSettled(j: FlowJob): 'done' | 'skipped' | null {
  const s = j.inspection?.status;
  if (s === 'COMPLETED') return 'done';
  if (s === 'SKIPPED') return 'skipped';
  return null;
}

/** The step the job is at now (null: cancelled). */
export function currentStep(j: FlowJob): FlowStepKey | null {
  if (j.status === 'CANCELLED') return null;
  if (has(FINISHED, j.status)) return 'closed';
  if (j.status === 'READY_FOR_COLLECTION') return j.quickbooksInvoiceNo ? 'closed' : 'invoice';
  if (has(AT_WORK, j.status)) return 'work';
  if (j.status === 'AWAITING_PARTS') return 'parts';
  return inspectionSettled(j) ? 'parts' : 'inspection';
}

/** Each step's state, for the stepper. */
export function flowSteps(j: FlowJob): { key: FlowStepKey; label: string; state: StepState }[] {
  const now = currentStep(j);
  const order = FLOW_STEPS.map((s) => s.key);
  const at = now ? order.indexOf(now) : -1;
  const closed = has(FINISHED, j.status);
  return FLOW_STEPS.map((s, i) => {
    let state: StepState = i < at ? 'done' : i === at ? (closed ? 'done' : 'current') : 'todo';
    if (s.key === 'inspection' && i < at && inspectionSettled(j) !== 'done') state = 'skipped';
    // Collected before the QuickBooks invoice number was put on: still on Accounts' list.
    if (s.key === 'invoice' && closed && !j.quickbooksInvoiceNo) state = 'skipped';
    // Closed but the vehicle not yet collected: the last step is where it is now, as its badge says.
    if (s.key === 'closed' && j.status === 'CLOSED') state = 'current';
    return { key: s.key, label: s.label, state };
  });
}

/** What the timeline needs beyond the status: the dates and who/why (all optional; missing ones are left out). */
export type TimelineJob = FlowJob & {
  createdAt?: Date | null;
  createdByName?: string | null;
  inspection?: { status: string; completedAt?: Date | null; skippedAt?: Date | null; skipReason?: string | null; inspectedByName?: string | null } | null;
  partsCount?: number;
  /** When the last part was listed. */
  partsListedAt?: Date | null;
  workStartedAt?: Date | null;
  readyForCollectionAt?: Date | null;
  quickbooksUpdatedAt?: Date | null;
  checkedOutAt?: Date | null;
  closedAt?: Date | null;
  collectedByName?: string | null;
};

export type TimelineStep = { key: FlowStepKey; label: string; state: StepState; at: Date | null; detail: string | null };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The job's timeline on the Job Card (top to bottom): each step with when it
 * happened and one line of detail (who opened it, why the inspection was
 * skipped, the parts, who collected it). The QuickBooks invoice number itself
 * is only for Accounts and the GMD (`invoiceNumber`); everyone else reads
 * "Done in QuickBooks". Pure: the page and the tests read the same lines.
 */
export function flowTimeline(j: TimelineJob, opts: { invoiceNumber?: boolean } = {}): TimelineStep[] {
  const insp = j.inspection ?? null;
  return flowSteps(j).map((step) => {
    // A cancelled job was still checked in: that step is done, with its date.
    const s = j.status === 'CANCELLED' && step.key === 'check_in' ? { ...step, state: 'done' as StepState } : step;
    let at: Date | null = null;
    let detail: string | null = null;
    switch (s.key) {
      case 'check_in':
        at = j.createdAt ?? null;
        detail = j.createdByName ? `Opened by ${j.createdByName}` : null;
        break;
      case 'inspection':
        if (insp?.status === 'COMPLETED') { at = insp.completedAt ?? null; detail = insp.inspectedByName ? `Done by ${insp.inspectedByName}` : 'Done'; }
        else if (insp?.status === 'SKIPPED') { at = insp.skippedAt ?? null; detail = `Skipped${insp.skipReason ? `: ${insp.skipReason}` : ''}${insp.inspectedByName ? ` (${insp.inspectedByName})` : ''}`; }
        else if (s.state === 'skipped') { at = j.workStartedAt ?? null; detail = 'The work started without an inspection (it can still be done)'; }
        else if (s.state === 'current' && insp) detail = 'Started, not finished yet';
        else if (s.state === 'current') detail = 'Optional: do it, or skip it with a reason';
        break;
      case 'parts': {
        const n = j.partsCount ?? 0;
        if (n && s.state !== 'todo') at = j.partsListedAt ?? null;
        if (j.status === 'AWAITING_PARTS') detail = `Waiting for parts${n ? ` (${plural(n, 'part')} listed)` : ''}`;
        else if (n) detail = `${plural(n, 'part')} listed`;
        else if (s.state === 'done') detail = 'No parts listed';
        break;
      }
      case 'work':
        at = j.workStartedAt ?? null;
        // Work started, then stopped for a part: the job is back at "Parts needed"; this step says it was started.
        if (j.status === 'AWAITING_PARTS') detail = at ? 'Started, now paused: waiting for parts' : null;
        else detail = j.completedAt ? 'Work finished' : at ? 'Started' : null;
        break;
      case 'ready':
        at = j.readyForCollectionAt ?? null;
        if (s.state === 'current' || (s.state === 'todo' && j.completedAt)) detail = 'Waiting for the final checks';
        else if (s.state === 'done') detail = at ? 'The vehicle was ready for the customer' : 'Not marked ready before it left the workshop';
        break;
      case 'invoice':
        if (j.quickbooksInvoiceNo && s.state === 'todo') detail = 'QuickBooks invoice number already put on (before the work finished)';
        else if (j.quickbooksInvoiceNo) { at = j.quickbooksUpdatedAt ?? null; detail = opts.invoiceNumber ? `QuickBooks invoice ${j.quickbooksInvoiceNo}` : 'Done in QuickBooks'; }
        else if (s.state === 'skipped') detail = j.status === 'CLOSED' ? 'Closed before the QuickBooks invoice number was put on' : 'Collected before the QuickBooks invoice number was put on';
        else if (s.state === 'current') detail = 'Waiting for Accounts (QuickBooks invoice number)';
        // Work finished: the job is already on Accounts' Ready to invoice list.
        else if (s.state === 'todo' && j.completedAt) detail = 'Accounts can put the QuickBooks invoice number on now';
        break;
      case 'closed':
        at = j.checkedOutAt ?? j.closedAt ?? null;
        if (j.status === 'CHECKED_OUT') detail = j.collectedByName ? `Collected by ${j.collectedByName}` : 'Collected';
        else if (j.status === 'CLOSED') detail = 'Closed at the desk: waiting to be collected';
        break;
    }
    return { ...s, at, detail };
  });
}

/**
 * The Job Card's status badge in this edition: the name of the step the job
 * is at in the flow (so the badge and the stepper never disagree), with the
 * vehicle's own state where the step alone would mislead (closed but not yet
 * collected; ready and waiting for Accounts).
 */
export function flowBadgeLabel(j: FlowJob): string {
  if (j.status === 'CANCELLED') return 'Cancelled';
  if (j.status === 'CHECKED_OUT') return 'Collected and closed';
  if (j.status === 'CLOSED') return 'Closed: waiting to be collected';
  if (j.status === 'READY_FOR_COLLECTION') return 'Ready for collection';
  // Work finished, not yet ready: still the work step, but it says the work is done (it is on Accounts' list already).
  if (j.status === 'COMPLETED') return 'Work in progress: finished';
  const now = currentStep(j);
  return FLOW_STEPS.find((s) => s.key === now)?.label ?? 'Check in';
}

/** Stage filters for the Job Cards list ("?stage="), with what each shows. */
export const STAGE_FILTERS = [
  { key: 'open', label: 'In the workshop' },
  { key: 'inspection', label: 'Inspection' },
  { key: 'parts', label: 'Parts needed' },
  { key: 'work', label: 'Work in progress' },
  { key: 'ready', label: 'Ready for collection' },
  { key: 'invoice', label: 'Ready to invoice' },
  { key: 'closed', label: 'Collected and closed' },
] as const;
export type StageFilter = (typeof STAGE_FILTERS)[number]['key'];
export const isStageFilter = (v: unknown): v is StageFilter => STAGE_FILTERS.some((s) => s.key === v);

const SETTLED = { inspection: { is: { status: { in: ['COMPLETED', 'SKIPPED'] } } } };

/**
 * The database filter for a stage (a Prisma JobCard where, as plain data).
 * "invoice" is exactly Accounts' Ready to invoice list (lib/actions/job-card-ops.ts).
 */
export function stageWhere(stage: StageFilter): Record<string, unknown> {
  switch (stage) {
    case 'open': return { status: { in: [...OPEN_STATUSES] } };
    case 'inspection': return { status: { in: [...BEFORE_WORK] }, NOT: SETTLED };
    case 'parts': return { OR: [{ status: 'AWAITING_PARTS' }, { status: { in: [...BEFORE_WORK] }, ...SETTLED }] };
    case 'work': return { status: { in: [...AT_WORK] } };
    case 'ready': return { status: 'READY_FOR_COLLECTION' };
    case 'invoice': return readyToInvoiceWhere();
    case 'closed': return { status: { in: [...FINISHED] }, completedAt: { not: null } };
  }
}

/** Finished work with no QuickBooks invoice number yet (a cancelled job handed back has no completedAt and is never invoiced). */
export function readyToInvoiceWhere(): Record<string, unknown> {
  return { status: { in: [...INVOICE_STATUSES] }, completedAt: { not: null }, OR: [{ quickbooksInvoiceNo: null }, { quickbooksInvoiceNo: '' }] };
}

/** "2026-12-07" → that Lagos day's start; undefined for anything else. */
export function lagosDayStart(ymd: string | undefined | null): Date | undefined {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return undefined;
  const d = new Date(`${ymd}T00:00:00+01:00`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** A Lagos calendar date for a link ("2026-12-07"). */
export function lagosYmdOf(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
}

/** Which date a "from/to" range on the Job Cards list reads. */
export const DATE_FIELDS = { checked_in: 'createdAt', collected: 'checkedOutAt', ready: 'readyForCollectionAt', completed: 'completedAt', closed: 'closedAt' } as const;
/** How each date filter reads on the list. */
export const DATE_LABELS: Record<keyof typeof DATE_FIELDS, string> = { checked_in: 'Checked in', collected: 'Collected', ready: 'Ready for collection', completed: 'Work completed', closed: 'Closed' };
export type DateField = keyof typeof DATE_FIELDS;
export const isDateField = (v: unknown): v is DateField => typeof v === 'string' && v in DATE_FIELDS;

/** The date range filter: [from day, to day] inclusive, Lagos days. */
export function dateWhere(field: DateField, from?: string, to?: string): Record<string, unknown> {
  const a = lagosDayStart(from);
  const bStart = lagosDayStart(to);
  const b = bStart ? new Date(bStart.getTime() + 86_400_000) : undefined;
  if (!a && !b) return {};
  return { [DATE_FIELDS[field]]: { ...(a ? { gte: a } : {}), ...(b ? { lt: b } : {}) } };
}
