/**
 * Customer-friendly words for every workshop status — what it means for
 * the customer, in plain, reassuring English. Pure (no database), shared by
 * every customer portal page so a status always reads the same way.
 */

import { financeInEdition } from '@ejo/utils/edition';
import { yourBranch, YourBranch } from './words';

export type Tone = 'info' | 'progress' | 'attention' | 'success' | 'neutral' | 'danger';

export type StatusInfo = { label: string; explain: string; tone: Tone };

export const JOB_CARD_STATUS: Record<string, StatusInfo> = {
  CHECKED_IN: { label: 'Checked in', tone: 'info', explain: 'Your vehicle is with us. Our team is inspecting it and preparing your estimate.' },
  AWAITING_CUSTOMER_APPROVAL: { label: 'Waiting for your approval', tone: 'attention', explain: 'Your estimate is ready. Approve it here, with the link in our email, or by calling us, and we can start.' },
  IN_PROGRESS: { label: 'Work in progress', tone: 'progress', explain: 'Our technicians are working on your vehicle right now.' },
  AWAITING_PARTS: { label: 'Waiting for parts', tone: 'progress', explain: 'We’re waiting for a part to arrive. Work carries on the moment it’s here — nothing is needed from you.' },
  QUALITY_CHECK: { label: 'Final checks', tone: 'progress', explain: 'The work is done and we’re checking everything carefully before handing it back.' },
  COMPLETED: { label: 'Work completed', tone: 'success', explain: 'All the work is finished. We’ll let you know as soon as it’s ready to collect.' },
  READY_FOR_COLLECTION: { label: 'Ready for collection', tone: 'success', explain: 'Your vehicle is ready. Settle any balance and come and pick it up.' },
  CLOSED: { label: 'Signed off', tone: 'success', explain: 'Everything is settled and signed off. Your vehicle is ready to leave with you.' },
  CHECKED_OUT: { label: 'Collected', tone: 'neutral', explain: 'Your vehicle has left the workshop. Thank you for choosing us!' },
  CANCELLED: { label: 'Cancelled', tone: 'danger', explain: 'This Job Card was cancelled. If you paid anything, our team will talk to you about a refund.' },
};

/** The progress stepper — the steps every Job Card goes through. */
export const JOB_CARD_STEPS = ['Checked in', 'Approval', 'Repair', 'Final checks', 'Ready', 'Collected'] as const;

/**
 * The steps when finance is off (the short job flow, as on the paper job
 * card): there is no estimate to approve in EJO, so no "Approval" step; the
 * workshop's own steps (parts, invoicing) are not the customer's concern.
 * These five names are the only step names a customer reads in this
 * edition: the stepper, the timeline, the status badge, the overview, the
 * sign-in page, the notifications and the fleet report all use them.
 */
export const JOB_CARD_STEPS_OPERATIONS = ['Checked in', 'Inspection', 'Work in progress', 'Ready for collection', 'Collected'] as const;

/**
 * The operations-only edition (finance off, @ejo/utils/edition): the
 * workshop keeps estimates, invoices and payments outside EJO, so no status
 * may talk about approving an estimate, a balance, a deposit or a refund.
 * The label is never written here: it is the step the stepper shows as
 * current (jobCardProgress), so the badge and the stepper always agree.
 */
const OPERATIONS_WORDS: Record<string, Omit<StatusInfo, 'label'>> = {
  CHECKED_IN: { tone: 'info', explain: 'Your vehicle is with us. Our team is inspecting it and will contact you before any work starts.' },
  AWAITING_CUSTOMER_APPROVAL: { tone: 'info', explain: `Our team will contact you about the work on your vehicle before it starts. Questions? Call ${yourBranch()}.` },
  IN_PROGRESS: { tone: 'progress', explain: 'Our technicians are working on your vehicle right now.' },
  AWAITING_PARTS: { tone: 'progress', explain: 'We’re waiting for a part to arrive. Work carries on the moment it’s here — nothing is needed from you.' },
  QUALITY_CHECK: { tone: 'progress', explain: 'The work is done and we’re checking everything carefully before handing it back.' },
  COMPLETED: { tone: 'progress', explain: 'The work is finished. We’ll let you know as soon as your vehicle is ready for collection.' },
  READY_FOR_COLLECTION: { tone: 'success', explain: 'Your vehicle is ready. Come and pick it up whenever suits you.' },
  CLOSED: { tone: 'success', explain: 'Your vehicle is ready. Come and pick it up whenever suits you.' },
  CHECKED_OUT: { tone: 'neutral', explain: 'Your vehicle has left the workshop. Thank you for choosing us!' },
  CANCELLED: { tone: 'danger', explain: `This Job Card was cancelled. ${YourBranch()} will contact you about anything still open.` },
};

/** Each status with finance off, its label taken from the stepper (see OPERATIONS_WORDS). */
export const JOB_CARD_STATUS_OPERATIONS: Record<string, StatusInfo> = Object.fromEntries(
  Object.entries(OPERATIONS_WORDS).map(([s, w]) => [s, { label: operationsLabel(s), ...w }]),
);

function operationsLabel(status: string): string {
  const step = jobCardStepFor(status, false);
  if (step < 0) return status === 'CANCELLED' ? 'Cancelled' : titleCase(status);
  return JOB_CARD_STEPS_OPERATIONS[Math.min(step, JOB_CARD_STEPS_OPERATIONS.length - 1)]!;
}

export function jobCardStatus(s: string, finance: boolean = financeInEdition()): StatusInfo {
  return (!finance ? JOB_CARD_STATUS_OPERATIONS[s] : JOB_CARD_STATUS[s]) ?? JOB_CARD_STATUS[s] ?? { label: titleCase(s), tone: 'neutral', explain: '' };
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Which stage of the journey a record is in. A vehicle that has left (collected) is completed, whatever the paperwork says. */
export type Phase = 'active' | 'completed' | 'cancelled';

export function jobCardPhase(status: string, collected = false): Phase {
  if (status === 'CANCELLED') return 'cancelled';
  if (status === 'CHECKED_OUT' || collected) return 'completed';
  return 'active';
}

/** The stepper's steps for this edition. */
export function jobCardSteps(finance: boolean = financeInEdition()): readonly string[] {
  return finance ? JOB_CARD_STEPS : JOB_CARD_STEPS_OPERATIONS;
}

/** The current step for this edition's steps (jobCardSteps). -1 = cancelled. */
export function jobCardStepFor(status: string, finance: boolean = financeInEdition()): number {
  if (finance) return jobCardStep(status);
  switch (status) {
    // Checked in (done); the vehicle is being looked at before the work starts.
    case 'CHECKED_IN':
    case 'AWAITING_CUSTOMER_APPROVAL': return 1;
    case 'IN_PROGRESS':
    case 'AWAITING_PARTS':
    case 'QUALITY_CHECK':
    case 'COMPLETED': return 2;
    case 'READY_FOR_COLLECTION':
    case 'CLOSED': return 3;
    case 'CHECKED_OUT': return JOB_CARD_STEPS_OPERATIONS.length; // every step done
    default: return -1;
  }
}

/** Index of the current step (all earlier steps are done). -1 = cancelled. */
export function jobCardStep(status: string): number {
  switch (status) {
    case 'CHECKED_IN': return 0;
    case 'AWAITING_CUSTOMER_APPROVAL': return 1;
    case 'IN_PROGRESS':
    case 'AWAITING_PARTS': return 2;
    case 'QUALITY_CHECK': return 3;
    case 'COMPLETED':
    case 'READY_FOR_COLLECTION':
    case 'CLOSED': return 4;
    case 'CHECKED_OUT': return 6; // every step done
    default: return -1;
  }
}

export type JobProgress = { info: StatusInfo; phase: Phase; step: number; steps: readonly string[] };

/**
 * The one source of what a customer reads about a Job Card's progress: the
 * status badge (label, tone, explanation), the phase, the steps and the
 * current step. With finance off the label IS the current step's name, so
 * the badge and the highlighted step can never disagree. A vehicle that has
 * been collected reads "Collected" on every step even if the Job Card is
 * closed afterwards (for example once Accounts has invoiced it).
 */
export function jobCardProgress(status: string, collected = false, finance: boolean = financeInEdition()): JobProgress {
  const phase = jobCardPhase(status, collected);
  if (finance) return { info: jobCardStatus(status, true), phase, step: jobCardStep(status), steps: JOB_CARD_STEPS };
  const effective = collected && status !== 'CANCELLED' ? 'CHECKED_OUT' : status;
  return { info: jobCardStatus(effective, false), phase, step: jobCardStepFor(effective, false), steps: JOB_CARD_STEPS_OPERATIONS };
}

/** Tone → badge classes (semantic colours; blue only for neutral information). */
export const TONE_BADGE: Record<Tone, string> = {
  info: 'bg-[var(--ejo-info)]/10 text-[var(--ejo-info)] ring-[var(--ejo-info)]/20',
  progress: 'bg-[var(--ejo-primary)]/10 text-[var(--ejo-primary)] ring-[var(--ejo-primary)]/20',
  attention: 'bg-[var(--ejo-warning)]/12 text-[#b45309] ring-[var(--ejo-warning)]/30 dark:text-[var(--ejo-warning)]',
  success: 'bg-[var(--ejo-success)]/12 text-[var(--ejo-success)] ring-[var(--ejo-success)]/25',
  neutral: 'bg-[var(--ejo-text-muted)]/10 text-[var(--ejo-text-muted)] ring-[var(--ejo-text-muted)]/20',
  danger: 'bg-[var(--ejo-error)]/10 text-[var(--ejo-error)] ring-[var(--ejo-error)]/20',
};

// ------------------------------------------------------------------- Support

/** A support request (hand-over to the team), in the customer's words. */
export const SUPPORT_STATUS: Record<string, StatusInfo> = {
  OPEN: { label: 'With our team', tone: 'info', explain: 'Our customer care team has your request and will reply here.' },
  WAITING_ON_CUSTOMER: { label: 'Waiting for your reply', tone: 'attention', explain: 'Our team replied and needs an answer from you.' },
  // Waiting on the manufacturer, a supplier or an insurer: still with the team.
  ON_HOLD: { label: 'With our team', tone: 'info', explain: 'Our team is waiting on someone else (for example the manufacturer or a supplier) and will update you here.' },
  RESOLVED: { label: 'Resolved', tone: 'success', explain: 'Our team marked this as sorted. Reply below if it is not.' },
  CLOSED: { label: 'Closed', tone: 'neutral', explain: 'This request is closed.' },
};
export function supportStatus(s: string): StatusInfo {
  return SUPPORT_STATUS[s] ?? { label: titleCase(s), tone: 'neutral', explain: '' };
}
