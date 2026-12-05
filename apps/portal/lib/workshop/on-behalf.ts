/**
 * Front Desk runs the whole job (the trial edition): it may do or skip any
 * workshop step on a Job Card in its branch, even while the Workshop
 * Supervisor and Technician roles are switched on. When the step belongs to
 * someone else, the person gives a short reason and the Job Card's history
 * reads "Done by Front Desk on behalf of the Technician — <reason>".
 *
 * Pure: the rules and the wording. The server side (who may cover a job) is
 * in lib/actions/workshop.ts.
 */

/** Whose step it is. */
export type StepRole = 'Workshop Supervisor' | 'Technician';

/** What is stored with the audit entry of a step done on someone else's behalf. */
export type OnBehalf = { doneBy: string; ofRole: StepRole; ofName?: string | null; reason: string };

export const REASON_MIN = 3;
/** What the job history says when the desk records a step for someone without a login (they can never do it themselves). */
export const NO_LOGIN_REASON = 'Recorded at the desk (no login)';
export const REASON_MAX = 300;

/** The person's own step: they are the job's supervisor or technician for it. */
export function ownsStep(userId: string, owners: (string | null | undefined)[]): boolean {
  return owners.some((o) => Boolean(o) && o === userId);
}

/** The reason, trimmed and checked; an error message when it is missing or too short. */
export function checkReason(reason: string | null | undefined, ofRole: StepRole): { ok: true; reason: string } | { ok: false; message: string } {
  const r = (reason ?? '').replace(/\s+/g, ' ').trim();
  if (r.length < REASON_MIN) {
    return { ok: false, message: `Give a short reason: you are doing this on behalf of the ${ofRole}.` };
  }
  return { ok: true, reason: r.slice(0, REASON_MAX) };
}

/** "Done by Front Desk on behalf of the Technician (Musa Bello) — waiting on the car's owner". */
export function onBehalfLine(o: Partial<OnBehalf> | null | undefined): string | null {
  if (!o || typeof o.doneBy !== 'string' || typeof o.ofRole !== 'string') return null;
  const of = o.ofName ? ` (${o.ofName})` : '';
  return `Done by ${o.doneBy} on behalf of the ${o.ofRole}${of}${o.reason ? ` — ${o.reason}` : ''}`;
}

/**
 * Whose step a status move is: signing the work off (completed, ready for
 * collection, sending it back for rework after sign-off) is the
 * supervisor's; the day-to-day moves are the technician's once one is
 * assigned, otherwise the supervisor's.
 */
export function statusStepRole(from: string, to: string, hasTechnician: boolean): StepRole {
  if (to === 'COMPLETED' || to === 'READY_FOR_COLLECTION') return 'Workshop Supervisor';
  if (to === 'IN_PROGRESS' && ['COMPLETED', 'READY_FOR_COLLECTION'].includes(from)) return 'Workshop Supervisor';
  return hasTechnician ? 'Technician' : 'Workshop Supervisor';
}

/** The label of the person covering: Front Desk, or the Owner/GMD. */
export function coverLabel(roleSlugs: readonly string[]): string {
  return roleSlugs.includes('front-desk') ? 'Front Desk' : 'the Owner/GMD';
}
