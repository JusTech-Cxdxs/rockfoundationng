/**
 * Who may be written on a Job Card as its supervisor or technician: the
 * workshop's own staff, never the Accountant, the Chairman, the GMD, Security
 * or the Store Keeper.
 *
 *  - Technician: someone in a workshop department (one workshop: "Workshop";
 *    older set-ups: Mechanical, Electrical and diagnostics, Body and spraying,
 *    Car wash) or holding the Technician role.
 *  - Supervisor: someone in a workshop department or holding the Workshop
 *    Supervisor role.
 *
 * Staff with no department and no role at all (a hand added without a login)
 * are kept: nothing says they are not workshop staff. Pure: unit-tested.
 */
import { WORK_DEPARTMENTS, WORKSHOP_SLUG } from './routing';

export const WORKSHOP_DEPARTMENT_SLUGS: readonly string[] = [WORKSHOP_SLUG, ...WORK_DEPARTMENTS.map((d) => d.slug)];

export type JobPersonFacts = { departmentSlug: string | null; departmentName: string | null; roleSlugs: readonly string[] };

/** A workshop department, by its slug, or by a name that says so (a department renamed or added by hand). */
export function isWorkshopDepartment(slug: string | null | undefined, name?: string | null): boolean {
  if (slug && WORKSHOP_DEPARTMENT_SLUGS.includes(slug)) return true;
  return Boolean(name && /workshop|mechanic|electric|body|spray|car ?wash/i.test(name));
}

/** Which of the two lists this person belongs on. */
export function jobPersonKinds(p: JobPersonFacts): { technician: boolean; supervisor: boolean } {
  const workshop = isWorkshopDepartment(p.departmentSlug, p.departmentName) || (!p.departmentSlug && !p.departmentName && p.roleSlugs.length === 0);
  return {
    technician: workshop || p.roleSlugs.includes('technician'),
    supervisor: workshop || p.roleSlugs.includes('workshop-supervisor'),
  };
}

/** "supervisor", "technician" or "supervisor and technician": only the roles this person holds on the job. */
export function peopleRolesText(isSupervisor: boolean, isTechnician: boolean): string {
  return [isSupervisor ? 'supervisor' : null, isTechnician ? 'technician' : null].filter(Boolean).join(' and ');
}

