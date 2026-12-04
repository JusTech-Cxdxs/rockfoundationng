import type { ReactNode } from 'react';
import { guardModule } from '@/lib/authz/server';

/** Parts requests (PRS) are drawn from the Store: Access denied while the Store is switched off, pasted links included. */
export default async function StoreOnly({ children }: { children: ReactNode }) {
  await guardModule('inventory', '/workshop/parts-requests');
  return children;
}
