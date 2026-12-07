import { allows, getPrincipal } from '@/lib/authz/server';

/**
 * Technicians work on the vehicle, not with the customer: the Job Card, its
 * list and its printouts show them no phone, address or customer messages,
 * unless they also hold a role that deals with customers. Accounts and the
 * desk keep them (the owner's decision).
 */
export async function hidesCustomerContact(): Promise<boolean> {
  const p = await getPrincipal();
  if (p.isSuperAdmin || !p.roleSlugs.includes('technician')) return false;
  for (const key of ['crm.view', 'workshop.customer.manage', 'workshop.customer.notify'] as const) {
    if (await allows(key)) return false;
  }
  return true;
}
