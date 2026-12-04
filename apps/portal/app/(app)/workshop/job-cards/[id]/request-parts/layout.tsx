import type { ReactNode } from 'react';
import { guardModule } from '@/lib/authz/server';

/** Raising a parts request (PRS) on a Job Card needs the Store: Access denied while the Store is switched off. */
export default async function StoreOnly({ children }: { children: ReactNode }) {
  await guardModule('inventory', '/workshop/job-cards/request-parts');
  return children;
}
