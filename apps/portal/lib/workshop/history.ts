/**
 * Job Card history lines that say for whom something was done (the audit
 * entries' metadata, as written by lib/actions/workshop.ts and
 * lib/actions/job-card-ops.ts). Pure: unit-tested, read by the Job Card page.
 */
import { quantityText } from '../job-card-ops-core';

/** "Supervisor: Ada Obi; Technician: removed": who is now on the job. */
export function peopleSetLine(m: { supervisor?: unknown; technician?: unknown; previousSupervisorId?: unknown; previousTechnicianId?: unknown }): string {
  const one = (name: unknown, before: unknown) => (typeof name === 'string' && name ? name : before ? 'removed' : 'nobody');
  return `Supervisor: ${one(m.supervisor, m.previousSupervisorId)}; Technician: ${one(m.technician, m.previousTechnicianId)}`;
}

/** "Front brake pads × 2 · added by Front Desk for the Technician (Musa Bello)". */
export function partNeededLine(m: { part?: unknown; quantity?: unknown; addedFor?: unknown }): string | null {
  if (typeof m.part !== 'string' || !m.part) return null;
  const qty = typeof m.quantity === 'number' || typeof m.quantity === 'string' ? ` × ${quantityText(Number(m.quantity))}` : '';
  const f = m.addedFor && typeof m.addedFor === 'object' ? (m.addedFor as { by?: unknown; ofRole?: unknown; ofName?: unknown }) : null;
  const forWhom = f && typeof f.by === 'string' && typeof f.ofRole === 'string' ? ` · added by ${f.by} for the ${f.ofRole}${typeof f.ofName === 'string' && f.ofName ? ` (${f.ofName})` : ''}` : '';
  return `${m.part}${qty}${forWhom}`;
}
