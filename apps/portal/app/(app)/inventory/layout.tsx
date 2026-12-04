import type { ReactNode } from 'react';
import { areaNotAtMyBranch, guardAnyPage, guardModule } from '@/lib/authz/server';
import { AreaNotHere } from '@/components/AreaNotHere';

/**
 * Server-side guard for /inventory — pasted links included. (the Store Keeper, supervisors and technicians, Accounts and the Owner.)
 * Someone whose own branch has no such area (the menu does not offer it) is
 * told so in place of the page.
 * While this module is switched off the whole tree opens Access denied, for everyone.
 */
export default async function Guard({ children }: { children: ReactNode }) {
  await guardModule('inventory', '/inventory');
  await guardAnyPage(['store.view'], '/inventory');
  const elsewhere = await areaNotAtMyBranch('inventory');
  if (elsewhere) return <AreaNotHere area="inventory" {...elsewhere} />;
  return children;
}
