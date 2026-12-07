/**
 * The protected pages and the permission(s) any of which opens them, and the
 * pages everyone signed in may open: read straight from the one page table
 * (lib/authz/routes.ts, which every page's guardRoute and the menu use).
 * Shared by the role-by-page browser test (e2e/role-matrix.spec.ts), the
 * demo role tour (lib/demo/tour.ts, tests/demo-tour.test.ts) and its e2e
 * proof — so a tour can never promise a page the rules refuse, or the reverse.
 */
import { COMING_SOON_SHOWN } from '../coming-soon';
import { ROUTE_RULES } from './routes';
import type { PermissionKey } from './catalogue';

const concrete = (pattern: string) => !pattern.includes('[');

/** Protected pages (no "[id]" in the address) and the permission(s) any of which opens them. */
export const AREAS: { url: string; needs: PermissionKey[]; multiBranch?: boolean }[] = ROUTE_RULES
  .filter((r) => r.needs && concrete(r.pattern))
  .map((r) => ({ url: r.pattern, needs: r.needs!, ...(r.multiBranch ? { multiBranch: true } : {}) }));

/** Everyone signed in may open these. */
export const EVERYONE: string[] = [
  ...ROUTE_RULES.filter((r) => r.everyone && concrete(r.pattern) && r.pattern !== '/access-denied').map((r) => r.pattern),
  ...COMING_SOON_SHOWN.map((m) => `/coming-soon/${m.key}`),
];
