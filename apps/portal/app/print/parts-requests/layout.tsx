import type { ReactNode } from 'react';
import { guardModule } from '@/lib/authz/server';

/** Printed parts requests (PRS): Store documents, Access denied while the Store is switched off. */
export default async function StoreDocument({ children }: { children: ReactNode }) {
  await guardModule('inventory', '/print/parts-requests');
  return children;
}
