import type { ReactNode } from 'react';
import { guardAnyPage } from '@/lib/authz/server';

/**
 * Server-side guard for everything under /audit-logs — pasted links included.
 * The audit trail is the Owner's (audit.view); the error log also opens from
 * the IT control room (the platform account). Each page then checks its own rule.
 */
export default async function Guard({ children }: { children: ReactNode }) {
  await guardAnyPage(['audit.view', 'it.control_room.view'], '/audit-logs');
  return children;
}
