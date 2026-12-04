import type { ReactNode } from 'react';
import { guardAnyPage } from '@/lib/authz/server';

/** Server-side guard for everything under /analytics — pasted links included. */
export default async function Guard({ children }: { children: ReactNode }) {
  await guardAnyPage(['analytics.operations.view', 'analytics.business.view'], '/analytics');
  return children;
}
