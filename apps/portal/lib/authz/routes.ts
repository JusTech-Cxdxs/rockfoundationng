/**
 * Who may open each page: the one table the menu (lib/authz/navigation.ts),
 * every page (guardRoute in lib/authz/server.ts) and the role-by-page browser
 * test share, so typing an address never opens what the menu does not offer.
 *
 *  - `needs`: any one of these permissions opens the page (decided by the
 *    catalogue, so a permission of a switched-off module opens nothing).
 *  - `everyone`: every signed-in member of the organisation (their own
 *    dashboard, notifications, reminders, profile, help).
 *  - `platform`: the platform support account may open it. With
 *    EDITION.platformSupportLimited it opens ONLY these: the IT control room
 *    and the system settings.
 *  - `multiBranch`: only while several branches are switched on
 *    (EDITION.multiBranch); one workshop never shows it.
 *
 * Patterns use the folder names of app/(app) and app/print: "[id]" matches
 * one segment. Pure: safe in server code and in tests.
 */
import { EDITION } from '@ejo/utils/edition';
import { isOffPermission } from '../edition';
import { moduleIsOn } from '../modules';
import { APPROVAL_PERMISSIONS, decide, type PermissionKey, type Principal } from './catalogue';

/** module: the page belongs to an area this edition may switch off (money, the parts store): closed to everyone while it is off. */
export type RouteRule = { pattern: string; needs?: PermissionKey[]; everyone?: boolean; platform?: boolean; multiBranch?: boolean; module?: 'money' | 'inventory' };

const WORKSHOP: PermissionKey[] = ['workshop.view'];
/** Customers and vehicles, and every vehicle in the workshop: the desk (Front Desk, the Administrator, the Owner), not the floor, whose people see their own jobs only. */
const DESK: PermissionKey[] = ['workshop.customer.manage', 'crm.view'];
const DATA_IMPORT: PermissionKey[] = ['dataexchange.import.run', 'dataexchange.import.approve'];
const ANALYTICS: PermissionKey[] = ['analytics.operations.view', 'analytics.business.view'];

export const ROUTE_RULES: RouteRule[] = [
  // Everyone's own
  { pattern: '/access-denied', everyone: true, platform: true },
  { pattern: '/dashboard', everyone: true, platform: true },
  { pattern: '/notifications', everyone: true },
  { pattern: '/profile', everyone: true, platform: true },
  { pattern: '/profile/enyo', everyone: true },
  { pattern: '/reminders', everyone: true },
  { pattern: '/reminders/new', everyone: true },
  { pattern: '/reminders/[id]/edit', everyone: true },
  { pattern: '/support/help', everyone: true, platform: true },
  { pattern: '/support/help/[id]', everyone: true, platform: true },
  { pattern: '/support/features', everyone: true },
  { pattern: '/coming-soon/[module]', everyone: true, platform: true },
  { pattern: '/approvals', needs: APPROVAL_PERMISSIONS },
  // Mail: the people who write to customers and staff
  { pattern: '/mail', needs: ['mail.use'] },
  { pattern: '/mail/compose', needs: ['mail.use'] },
  { pattern: '/mail/connect', needs: ['mail.use'] },
  { pattern: '/mail/consent', needs: ['mail.use'] },
  { pattern: '/mail/settings', needs: ['mail.use'] },
  // The Owner / GMD (and whoever they give it to)
  { pattern: '/analytics', needs: ANALYTICS },
  { pattern: '/analytics/workflows', needs: ANALYTICS },
  { pattern: '/it', needs: ['it.control_room.view'], platform: true },
  { pattern: '/audit-logs', needs: ['audit.view'] },
  { pattern: '/audit-logs/errors', needs: ['audit.view', 'it.control_room.view'], platform: true },
  { pattern: '/integrity', needs: ['integrity.review'] },
  { pattern: '/integrity/[id]', needs: ['integrity.review'] },
  { pattern: '/enyo/learning', needs: ['enyo.manage'] },
  // Staff and structure
  { pattern: '/users', needs: ['admin.users.manage'] },
  { pattern: '/users/new', needs: ['admin.users.manage'] },
  { pattern: '/users/[id]', needs: ['admin.users.manage'] },
  { pattern: '/recycle-bin', needs: ['admin.recycle_bin.manage'] },
  { pattern: '/structure', needs: ['admin.structure.manage'] },
  { pattern: '/branches', needs: ['admin.structure.manage'], multiBranch: true },
  { pattern: '/branches/[id]', needs: ['admin.structure.manage'] },
  { pattern: '/organisation', needs: ['admin.organisation.manage'] },
  { pattern: '/roles', needs: ['admin.roles.manage'], platform: true },
  { pattern: '/roles/[id]', needs: ['admin.roles.manage'], platform: true },
  { pattern: '/permissions', needs: ['admin.roles.manage'], platform: true },
  // System settings
  { pattern: '/settings', needs: ['admin.settings.manage'], platform: true },
  { pattern: '/settings/whatsapp', needs: ['admin.settings.manage'], platform: true },
  { pattern: '/settings/bookings', needs: ['admin.organisation.manage'] },
  { pattern: '/settings/money', needs: ['admin.organisation.manage'] },
  { pattern: '/settings/quickbooks', needs: ['money.quickbooks.export'] },
  { pattern: '/settings/enyo', needs: ['enyo.manage'] },
  { pattern: '/settings/support', needs: ['support.manage'] },
  { pattern: '/settings/support/enyo', needs: ['support.manage'] },
  { pattern: '/settings/support/follow-ups', needs: ['support.manage'] },
  { pattern: '/settings/support/hours', needs: ['support.manage'] },
  { pattern: '/settings/support/teams', needs: ['support.manage'] },
  { pattern: '/settings/support/teams/[id]', needs: ['support.manage'] },
  // Broadcasts
  { pattern: '/notifications/broadcasts', needs: ['notifications.broadcast.send'] },
  { pattern: '/notifications/broadcasts/new', needs: ['notifications.broadcast.send'] },
  { pattern: '/notifications/broadcasts/[id]', needs: ['notifications.broadcast.send'] },
  { pattern: '/notifications/broadcasts/analytics', needs: ['notifications.broadcast.send'] },
  // The workshop
  { pattern: '/workshop', needs: WORKSHOP },
  { pattern: '/workshop/job-cards', needs: WORKSHOP },
  { pattern: '/workshop/job-cards/[id]', needs: ['workshop.job_card.view'] },
  { pattern: '/workshop/job-cards/[id]/inspection', needs: WORKSHOP },
  { pattern: '/workshop/job-cards/[id]/request-parts', needs: ['sourcing.request'], module: 'inventory' },
  { pattern: '/workshop/customers', needs: DESK },
  { pattern: '/workshop/vehicles', needs: DESK },
  { pattern: '/workshop/vehicles/[id]/edit', needs: ['workshop.customer.manage'] },
  { pattern: '/workshop/custody', needs: DESK },
  { pattern: '/workshop/service-tracker', needs: DESK },
  { pattern: '/workshop/bookings', needs: ['workshop.appointment.view'] },
  // Accounts' list to estimate and buy from (Front Desk lists the parts on each Job Card).
  { pattern: '/workshop/parts-needed', needs: ['workshop.quickbooks_ref.manage'] },
  { pattern: '/workshop/ready-to-invoice', needs: ['workshop.quickbooks_ref.manage'] },
  { pattern: '/workshop/parts-requests', needs: ['store.view'], module: 'inventory' },
  { pattern: '/workshop/parts-requests/[id]', needs: ['store.view'], module: 'inventory' },
  { pattern: '/workshop/refunds', needs: ['workshop.refund.record', 'workshop.payment.record'], module: 'money' },
  { pattern: '/vehicles/[vin]', needs: ['workshop.view', 'crm.view', 'security.view'] },
  // Customers
  { pattern: '/crm', needs: ['crm.view'] },
  { pattern: '/crm/customers/[id]', needs: ['crm.view'] },
  { pattern: '/crm/callbacks', needs: ['crm.manage'] },
  { pattern: '/crm/ratings', needs: ['crm.view'] },
  { pattern: '/crm/complaints', needs: ['support.tickets.manage'] },
  { pattern: '/crm/support', needs: ['support.tickets.manage'] },
  { pattern: '/crm/support/new', needs: ['support.tickets.manage'] },
  { pattern: '/crm/support/[id]', needs: ['support.tickets.manage'] },
  { pattern: '/crm/support/analytics', needs: ['support.tickets.manage'] },
  { pattern: '/crm/support/enyo', needs: ['support.tickets.manage'] },
  // The gate
  { pattern: '/security', needs: ['security.view'] },
  { pattern: '/security/vehicles', needs: ['security.view'] },
  { pattern: '/security/vehicles-inside', needs: ['security.view'] },
  { pattern: '/security/vehicles/exits', needs: ['security.view'] },
  { pattern: '/security/vehicles/exits/[id]', needs: ['security.view'] },
  { pattern: '/security/vehicles/release/[id]', needs: ['security.view'] },
  // Staff calendars (the Owner, and the Chairman when on)
  { pattern: '/schedule', needs: ['schedule.view', 'schedule.manage'] },
  { pattern: '/schedule/new', needs: ['schedule.view', 'schedule.manage'] },
  { pattern: '/schedule/[id]', needs: ['schedule.view', 'schedule.manage'] },
  { pattern: '/schedule/[id]/edit', needs: ['schedule.view', 'schedule.manage'] },
  { pattern: '/schedule/aides', needs: ['schedule.manage'] },
  { pattern: '/schedule/appointments', needs: ['schedule.view', 'schedule.manage'] },
  { pattern: '/schedule/availability', needs: ['schedule.view', 'schedule.manage'] },
  { pattern: '/schedule/calendar', needs: ['schedule.view', 'schedule.manage'] },
  { pattern: '/schedule/rooms', needs: ['schedule.view', 'schedule.manage'] },
  // Warranty
  { pattern: '/warranty', needs: ['workshop.warranty.report'] },
  { pattern: '/warranty/claims', needs: ['workshop.warranty.claims', 'workshop.warranty.report'], module: 'inventory' },
  { pattern: '/warranty/claims/[id]', needs: ['workshop.warranty.claims', 'workshop.warranty.report'], module: 'inventory' },
  // Data Exchange
  { pattern: '/data-exchange', needs: DATA_IMPORT },
  { pattern: '/data-exchange/new', needs: ['dataexchange.import.run'] },
  { pattern: '/data-exchange/imports/[id]', needs: DATA_IMPORT },
  { pattern: '/data-exchange/timeline', needs: DATA_IMPORT },
  { pattern: '/data-exchange/cutover', needs: DATA_IMPORT },
  { pattern: '/data-exchange/cutover/[branchId]', needs: DATA_IMPORT },
  { pattern: '/data-exchange/documents', needs: ['dataexchange.export.sensitive'], module: 'money' },
  { pattern: '/data-exchange/exports', needs: ['dataexchange.export.run'] },
  { pattern: '/data-exchange/exports/[id]', needs: ['dataexchange.export.run'] },
  // Money (switched off in this edition)
  { pattern: '/money/statements', needs: ['money.statement.view'] },
  { pattern: '/money/statements/[customerId]', needs: ['money.statement.view'] },
  { pattern: '/money/credit-notes', needs: ['money.credit_note.request', 'money.credit_note.approve'] },
  { pattern: '/money/quickbooks', needs: ['money.quickbooks.export'] },
  { pattern: '/money/quickbooks/exports/[id]', needs: ['money.quickbooks.export'] },
  // The parts store (switched off in this edition)
  { pattern: '/inventory', needs: ['store.view'], module: 'inventory' },
  { pattern: '/inventory/analytics', needs: ['analytics.inventory.view'], module: 'inventory' },
  { pattern: '/inventory/counter-sales', needs: ['store.counter.sell', 'workshop.payment.record'], module: 'inventory' },
  { pattern: '/inventory/counter-sales/new', needs: ['store.counter.sell'], module: 'inventory' },
  { pattern: '/inventory/counter-sales/[id]', needs: ['store.counter.sell', 'workshop.payment.record'], module: 'inventory' },
  { pattern: '/inventory/estimate-matching', needs: ['store.matching'], module: 'inventory' },
  { pattern: '/inventory/estimate-matching/[jobCardId]', needs: ['store.matching'], module: 'inventory' },
  { pattern: '/inventory/goods-receipts', needs: ['store.grn.record', 'store.cost.view'], module: 'inventory' },
  { pattern: '/inventory/goods-receipts/new', needs: ['store.grn.record'], module: 'inventory' },
  { pattern: '/inventory/goods-receipts/[id]', needs: ['store.grn.record', 'store.cost.view'], module: 'inventory' },
  { pattern: '/inventory/part-types', needs: ['store.view'], module: 'inventory' },
  { pattern: '/inventory/parts', needs: ['store.view'], module: 'inventory' },
  { pattern: '/inventory/parts/[id]', needs: ['store.view'], module: 'inventory' },
  { pattern: '/inventory/parts/[id]/edit', needs: ['store.parts.manage'], module: 'inventory' },
  { pattern: '/inventory/pricing', needs: ['store.cost.view'], module: 'inventory' },
  { pattern: '/inventory/reports', needs: ['store.view'], module: 'inventory' },
  { pattern: '/inventory/stock-counts', needs: ['store.stock.count', 'store.stock.approve'], module: 'inventory' },
  { pattern: '/inventory/stock-counts/new', needs: ['store.stock.count'], module: 'inventory' },
  { pattern: '/inventory/stock-counts/[id]', needs: ['store.stock.count', 'store.stock.approve'], module: 'inventory' },
  { pattern: '/inventory/suppliers', needs: ['store.view'], module: 'inventory' },
  // Printouts
  { pattern: '/print/job-cards/[id]', needs: ['workshop.job_card.view'] },
  { pattern: '/print/job-cards/[id]/estimate', needs: ['workshop.estimate.edit'], module: 'money' },
  { pattern: '/print/vehicle-inspections/[id]', needs: ['workshop.job_card.view'] },
  { pattern: '/print/vehicle-exit/[id]', needs: ['security.view', 'workshop.close.request'] },
  { pattern: '/print/invoices/[id]', needs: ['workshop.payment.record'], module: 'money' },
  { pattern: '/print/receipts/[id]', needs: ['workshop.payment.record'], module: 'money' },
  { pattern: '/print/refunds/[id]', needs: ['workshop.refund.record'], module: 'money' },
  { pattern: '/print/parts-requests/[id]', needs: ['store.view'], module: 'inventory' },
];

const segs = (path: string) => path.split('?')[0]!.split('#')[0]!.replace(/\/+$/, '').split('/').filter(Boolean);

/** The rule for a concrete path ("/workshop/job-cards/abc") or a pattern. Exact segment match; literal segments win over "[x]". */
export function ruleFor(path: string): RouteRule | null {
  const want = segs(path);
  let best: { rule: RouteRule; literals: number } | null = null;
  for (const rule of ROUTE_RULES) {
    const pat = segs(rule.pattern);
    if (pat.length !== want.length) continue;
    let literals = 0;
    let ok = true;
    for (let i = 0; i < pat.length; i++) {
      if (pat[i]!.startsWith('[')) continue;
      if (pat[i] !== want[i]) { ok = false; break; }
      literals++;
    }
    if (ok && (!best || literals > best.literals)) best = { rule, literals };
  }
  return best?.rule ?? null;
}

/** May this person open this page? A page with no rule is refused (every page has one: tests/routes.test.ts). */
export function routeAllowed(p: Principal, path: string): boolean {
  const rule = ruleFor(path);
  if (!rule) return false;
  if (rule.multiBranch && !EDITION.multiBranch) return false;
  if (rule.module && !moduleIsOn(rule.module)) return false;
  if (p.isSuperAdmin && EDITION.platformSupportLimited) {
    if (!rule.platform) return false;
    return rule.everyone || (rule.needs ?? []).some((k) => !isOffPermission(k) && decide(p, k).allowed);
  }
  if (rule.everyone) return true;
  return (rule.needs ?? []).some((k) => !isOffPermission(k) && decide(p, k).allowed);
}
