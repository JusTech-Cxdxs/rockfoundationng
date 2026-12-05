/**
 * Customer-friendly words for every workshop status — what it means for
 * the customer, in plain, reassuring English. Pure (no database), shared by
 * every customer portal page so a status always reads the same way.
 */

import { financeInEdition } from '@ejo/utils/edition';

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

/**
 * The operations-only edition (finance off, @ejo/utils/edition): the
 * workshop keeps estimates, invoices and payments outside EJO and sends
 * them to the customer itself, so no status may talk about approving an
 * estimate here, a balance, a deposit or a refund. Only the statuses whose
 * words mention money are replaced; the rest read the same.
 */
export const JOB_CARD_STATUS_OPERATIONS: Record<string, StatusInfo> = {
  CHECKED_IN: { label: 'Checked in', tone: 'info', explain: 'Your vehicle is with us. Our team is inspecting it and will contact you before any work starts.' },
  AWAITING_CUSTOMER_APPROVAL: { label: 'Waiting to start', tone: 'attention', explain: 'Our team will contact you about the work on your vehicle before it starts. Questions? Call your branch.' },
  READY_FOR_COLLECTION: { label: 'Ready for collection', tone: 'success', explain: 'Your vehicle is ready. Come and pick it up whenever suits you.' },
  CLOSED: { label: 'Signed off', tone: 'success', explain: 'Everything is signed off. Your vehicle is ready to leave with you.' },
  CANCELLED: { label: 'Cancelled', tone: 'danger', explain: 'This Job Card was cancelled. Your branch will contact you about anything still open.' },
};

export function jobCardStatus(s: string, finance: boolean = financeInEdition()): StatusInfo {
  return (!finance ? JOB_CARD_STATUS_OPERATIONS[s] : undefined) ?? JOB_CARD_STATUS[s] ?? { label: titleCase(s), tone: 'neutral', explain: '' };
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Which stage of the journey a record is in. */
export type Phase = 'active' | 'completed' | 'cancelled';

export function jobCardPhase(status: string): Phase {
  if (status === 'CANCELLED') return 'cancelled';
  if (status === 'CHECKED_OUT') return 'completed';
  return 'active';
}

/** The progress stepper — the steps every Job Card goes through. */
export const JOB_CARD_STEPS = ['Checked in', 'Approval', 'Repair', 'Final checks', 'Ready', 'Collected'] as const;

/**
 * The steps when finance is off (the short job flow, as on the paper job
 * card): there is no estimate to approve in EJO, so no "Approval" step; the
 * workshop's own steps (parts, invoicing) are not the customer's concern.
 */
export const JOB_CARD_STEPS_OPERATIONS = ['Checked in', 'Inspection', 'Work in progress', 'Ready for collection', 'Collected'] as const;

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
