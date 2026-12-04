import type { ReactNode } from 'react';
import { areaNotAtMyBranch, guardAnyPage } from '@/lib/authz/server';
import { AreaNotHere } from '@/components/AreaNotHere';

/**
 * Server-side guard for /workshop — pasted links included. (Workshop staff, Accounts, the Store Keeper and the Owner.)
 * Someone whose own branch has no such area (the menu does not offer it) is
 * told so in place of the page.
 */
export default async function Guard({ children }: { children: ReactNode }) {
  // Each page checks its own route (lib/authz/routes.ts): Accounts opens only
  // Ready to invoice, the parts-needed list and a Job Card from them.
  await guardAnyPage(['workshop.view', 'workshop.job_card.view', 'workshop.quickbooks_ref.manage', 'workshop.parts_needed.view'], '/workshop');
  const elsewhere = await areaNotAtMyBranch('workshop');
  if (elsewhere) return <AreaNotHere area="workshop" {...elsewhere} />;
  return children;
}
