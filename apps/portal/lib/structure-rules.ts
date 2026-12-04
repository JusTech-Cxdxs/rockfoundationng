import { EDITION } from '@ejo/utils/edition';
import { moduleIsOn } from './modules';
import { WORK_DEPARTMENTS } from './workshop/routing';

/** Departments the workflows depend on — renameable, never switched off. (Every edition's; see systemDepartments.) */
const ALL_SYSTEM_DEPARTMENTS: { slug: string; name: string; why: string }[] = [
  { slug: 'workshop', name: 'Workshop', why: 'Anchors the branch’s workshop (Job Cards and their numbering).' },
  ...WORK_DEPARTMENTS,
  { slug: 'store', name: 'Store', why: 'Parts, stock, receipts and releases.' },
  { slug: 'front-office', name: 'Front Office', why: 'Front Desk and customer care: receives customers and vehicles and runs the job cards.' },
  { slug: 'accounts', name: 'Accounts', why: 'QuickBooks numbers on finished jobs and the Ready to invoice list.' },
];
/** The simple set (EDITION.simpleDepartments): each staff record is in one of these. */
const SIMPLE_SLUGS = ['workshop', 'front-office', 'accounts'];
/** A department of one of these kinds is protected wherever it exists, whichever edition made it. */
export const SYSTEM_DEPARTMENT_SLUGS = new Set(ALL_SYSTEM_DEPARTMENTS.map((d) => d.slug));

/**
 * The standard departments as this edition creates them. With Inventory off
 * (lib/modules.ts) a workshop has no Store
 * department: parts bought for a job are priced on its estimate.
 */
export function systemDepartments(store: boolean = moduleIsOn('inventory'), simple: boolean = EDITION.simpleDepartments): { slug: string; name: string; why: string }[] {
  if (simple) return ALL_SYSTEM_DEPARTMENTS.filter((d) => SIMPLE_SLUGS.includes(d.slug));
  return ALL_SYSTEM_DEPARTMENTS.filter((d) => !SIMPLE_SLUGS.includes(d.slug) || d.slug === 'workshop').filter((d) => store || d.slug !== 'store');
}
/** This edition's standard departments (what a new workshop gets, and what the Structure page lists). */
export const SYSTEM_DEPARTMENTS = systemDepartments();
