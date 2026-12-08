import { dayKind, lagosYmd } from '@/lib/nigeria-calendar';
import { moduleIsOn } from '@/lib/modules';
import { EDITION, financeInEdition } from '@ejo/utils/edition';

/**
 * Notification rules — plain functions shared by the server, the pages and
 * the tests. Nothing here touches the database.
 */

/** Areas of the business and the record types that belong to each. */
export const AREAS: Record<string, string[]> = {
  WORKSHOP: ['JobCard', 'CustomerVehicle', 'Customer', 'VehicleInspection', 'EstimateLineItem', 'SupportTicket'],
  STORE: ['Part', 'PartType', 'PartCategory', 'PartRequestSlip', 'GoodsReceipt', 'PricingAlert'],
  SECURITY: ['VehicleGateExit'],
};

/** Areas that belong to a module that can be switched off (lib/modules.ts): not offered as a filter, nobody follows them. */
const AREA_MODULE: Record<string, string> = { STORE: 'inventory' };
/** Whether an activity area is part of this edition. */
export function areaShown(area: string): boolean {
  return !AREA_MODULE[area] || moduleIsOn(AREA_MODULE[area]!);
}

/** Record types of a module that is switched off: their pages are not found, so their links open the Audit Logs. */
function recordIsOff(entityType: string): boolean {
  return Object.entries(AREA_MODULE).some(([area, mod]) => !moduleIsOn(mod) && AREAS[area]!.includes(entityType));
}

/** The people who run an area see EVERYTHING in it; the Owner sees everything.
 * Everyone else (supervisors and technicians included) hears about the
 * records they are part of: their own jobs and requests. */
export const ROLE_AREAS: Record<string, string[]> = {
  'front-desk': ['WORKSHOP'],
  'store-keeper': ['STORE'],
  security: ['SECURITY'],
};
export const ALL_ACTIVITY_ROLES = ['owner'];

/** Bookkeeping entries that are never shown as activity. */
/** Routine machinery — recorded for audit and health, never shown as people's activity. */
// Kept in Audit Logs and on the customer's CRM page, but not news for staff:
// routine sign-ins and password activity by customers on their own portal.
export const HIDDEN_ACTIONS = [
  'security.email_sent', 'security.email_failed', 'system.job_run', 'job_card.rating_requested',
  'customer.signed_in', 'customer.password_reset_requested', 'customer.password_reset', 'customer.password_changed', 'customer.preferences_updated',
  // Personal: a person's own reminders (kept in Audit Logs, never news for colleagues).
  'reminder.sent', 'reminder.created', 'reminder.changed', 'reminder.snoozed', 'reminder.done', 'reminder.cancelled', 'reminder.delegate_granted', 'reminder.delegate_withdrawn',
  // v37: sign-ins are security records, not news; integrity alerts are shown only on the Integrity page and to its reviewers (never to the person they are about).
  'user.signed_in', 'user.sign_in_failed', 'customer.sign_in_failed',
  // Refused attempts are security records (Audit Logs), never news.
  'access.denied',
  'integrity.alert_raised', 'integrity.alert_reviewed', 'integrity.scan',
];

/**
 * Activity of Money and the parts store: never news while those modules are
 * switched off (the operations-only edition keeps finance and stock in
 * QuickBooks), so no amount reaches anyone's bell from older records.
 */
export const MONEY_AND_STORE_ACTIONS = [
  'counter_sale.made', 'credit.closed_over_limit', 'credit_note.requested', 'credit_note.approved', 'credit_note.declined',
  'estimate.approval_link_sent', 'estimate.approved', 'estimate.customer_approved', 'estimate.customer_notified', 'estimate.discount_approved',
  'estimate.line_item_added', 'estimate.line_item_removed', 'estimate.line_item_updated', 'estimate.manager_approved', 'estimate.returned_for_changes',
  'estimate.store_matching_completed', 'estimate.store_matching_requested', 'estimate.submitted', 'estimate_line.store_matched',
  'goods_receipt.line_cost_updated', 'goods_receipt.recorded', 'goods_receipt.updated', 'invoice.emailed', 'invoice.issued',
  'part.alternative_units_updated', 'part.created', 'part.fitment_added', 'part.fitment_removed', 'part.fitment_updated', 'part.selling_price_set',
  'part.stock_levels_set', 'part.target_margin_set', 'part.updated', 'part_category.created', 'part_request_slip.hod_approved', 'part_request_slip.rejected',
  'part_request_slip.released', 'part_request_slip.requested', 'part_request_slip.store_approved', 'part_type.created',
  'payment.approved', 'payment.recorded', 'pricing_alert.dismissed', 'quickbooks.export_created', 'quickbooks.export_downloaded',
  'quickbooks.online_connected', 'quickbooks.online_disconnected', 'quickbooks.online_sent', 'refund.completed', 'refund.recorded',
  'stock_count.approved', 'stock_count.recorded', 'stock_count.rejected',
];

/** Shown as news to Accounts and managers, never to a technician who cannot see the QuickBooks numbers. */
export const TECHNICIAN_HIDDEN_ACTIONS = ['job_card.quickbooks_numbers_set'] as const;

/** The actions never shown as news in this edition. */
export const HIDDEN_ACTIONS_IN_EDITION: string[] = financeInEdition() ? HIDDEN_ACTIONS : [...HIDDEN_ACTIONS, ...MONEY_AND_STORE_ACTIONS];

export function entityTypesForRoles(slugs: string[]): string[] | 'ALL' {
  if (slugs.some((s) => ALL_ACTIVITY_ROLES.includes(s))) return 'ALL';
  const types = new Set<string>();
  for (const s of slugs) for (const area of (ROLE_AREAS[s] ?? []).filter(areaShown)) for (const t of AREAS[area] ?? []) types.add(t);
  return [...types];
}

/** The exact page of a record. */
export function recordUrl(entityType: string, id: string): string {
  const map: Record<string, string> = {
    JobCard: `/workshop/job-cards/${id}`,
    CustomerVehicle: `/workshop/vehicles/${id}/edit`,
    Customer: `/crm/customers/${id}`,
    SupportTicket: `/crm/support/${id}`,
    PartRequestSlip: `/workshop/parts-requests/${id}`,
    Part: `/inventory/parts/${id}`,
    GoodsReceipt: `/inventory/goods-receipts/${id}`,
    PartType: '/inventory/part-types',
    PartCategory: '/inventory',
    PricingAlert: '/inventory/pricing',
    EstimateLineItem: '/workshop',
    VehicleInspection: '/workshop',
    VehicleGateExit: `/security/vehicles/exits/${id}`,
    Broadcast: `/notifications/broadcasts/${id}`,
    Announcement: '/notifications/broadcasts',
    Organisation: '/organisation',
    Branch: '/branches',
    Reminder: '/reminders',
    MailAccount: '/mail/settings',
    ReminderDelegate: '/reminders',
    StaffAppointment: `/schedule/${id}`,
    MeetingRoom: '/schedule/rooms',
    CalendarDelegate: '/schedule/aides',
  };
  if (recordIsOff(entityType)) return '/audit-logs';
  return map[entityType] ?? '/audit-logs';
}

export function areaOf(entityType: string): string {
  for (const [area, types] of Object.entries(AREAS)) if (types.includes(entityType)) return area;
  return 'SYSTEM';
}

export const AREA_LABEL: Record<string, string> = { WORKSHOP: 'Workshop', STORE: 'Store', SECURITY: 'Gate', SYSTEM: 'System' };
/** The activity areas people can filter by (Store only where the module is on). */
export const ACTIVITY_AREAS: string[] = Object.keys(AREA_LABEL).filter(areaShown);

// ── Broadcasts ──────────────────────────────────────────────────────────

export type CategoryMeta = { label: string; icon: string; chip: string; bar: string; emailColor: string; heading: string };
export const BROADCAST_CATEGORY: Record<string, CategoryMeta> = {
  NEWS: { label: 'News', icon: '📰', chip: 'bg-[var(--ejo-info)]/15 text-[var(--ejo-info)]', bar: 'border-l-[var(--ejo-info)]', emailColor: '#2563EB', heading: 'News' },
  ANNOUNCEMENT: { label: 'Announcement', icon: '📢', chip: 'bg-[var(--ejo-primary)]/15 text-[var(--ejo-primary)]', bar: 'border-l-[var(--ejo-primary)]', emailColor: '#16A34A', heading: 'Announcement' },
  IMPORTANT: { label: 'Important', icon: '⭐', chip: 'bg-[var(--ejo-warning)]/15 text-[var(--ejo-warning)]', bar: 'border-l-[var(--ejo-warning)]', emailColor: '#D97706', heading: 'Important notice' },
  URGENT: { label: 'Urgent', icon: '⚠️', chip: 'bg-[var(--ejo-error)]/15 text-[var(--ejo-error)]', bar: 'border-l-[var(--ejo-error)]', emailColor: '#DC2626', heading: 'Urgent' },
  SECURITY_ALERT: { label: 'Security alert', icon: '🚨', chip: 'bg-[var(--ejo-error)]/20 text-[var(--ejo-error)]', bar: 'border-l-[var(--ejo-error)]', emailColor: '#B91C1C', heading: 'Security alert' },
  MAINTENANCE: { label: 'Maintenance', icon: '🛠️', chip: 'bg-[var(--ejo-text-muted)]/10 text-[var(--ejo-text-muted)]', bar: 'border-l-[var(--ejo-text-muted)]', emailColor: '#475569', heading: 'Planned maintenance' },
  GREETING: { label: 'Greeting', icon: '🎉', chip: 'bg-[var(--ejo-success)]/15 text-[var(--ejo-success)]', bar: 'border-l-[var(--ejo-success)]', emailColor: '#059669', heading: 'Greetings' },
};
export const BROADCAST_CATEGORIES = Object.keys(BROADCAST_CATEGORY);

/** How long a broadcast runs. */
export const DURATIONS: { value: string; label: string }[] = [
  { value: 'm5', label: '5 minutes' }, { value: 'm10', label: '10 minutes' }, { value: 'm20', label: '20 minutes' }, { value: 'm30', label: '30 minutes' },
  { value: 'h1', label: '1 hour' }, { value: 'h2', label: '2 hours' }, { value: 'h4', label: '4 hours' }, { value: 'h8', label: '8 hours' }, { value: 'h12', label: '12 hours' },
  { value: 'w1', label: '1 working day' }, { value: 'w2', label: '2 working days' }, { value: 'w3', label: '3 working days' }, { value: 'w5', label: '5 working days' }, { value: 'w10', label: '10 working days' },
  { value: 'd7', label: '1 week' }, { value: 'd30', label: '1 month (30 days)' },
  { value: 'none', label: 'Until stopped' },
];

/** End of a broadcast that starts at `start` and runs for `code`. Working
 * days skip weekends and Nigerian public holidays and end at 5 pm Lagos. */
export function broadcastEnd(start: Date, code: string): Date | null {
  if (code === 'none') return null;
  const n = Number(code.slice(1));
  if (!Number.isInteger(n) || n < 1) throw new Error('Unknown duration.');
  const kind = code[0];
  if (kind === 'm') return new Date(start.getTime() + n * 60000);
  if (kind === 'h') return new Date(start.getTime() + n * 3600000);
  if (kind === 'd') return new Date(start.getTime() + n * 86400000);
  if (kind === 'w') {
    let day = lagosYmd(start);
    let counted = dayKind(day).working ? 1 : 0;
    while (counted < n) {
      const d = new Date(`${day}T12:00:00+01:00`);
      d.setUTCDate(d.getUTCDate() + 1);
      day = d.toISOString().slice(0, 10);
      if (dayKind(day).working) counted += 1;
    }
    return new Date(`${day}T17:00:00+01:00`);
  }
  throw new Error('Unknown duration.');
}

export function durationLabel(code: string): string {
  return DURATIONS.find((d) => d.value === code)?.label ?? code;
}

export type BroadcastState = 'SCHEDULED' | 'LIVE' | 'ENDED' | 'STOPPED';
export function broadcastState(b: { isActive: boolean; startsAt: Date; endsAt: Date | null; stoppedAt: Date | null }, now: Date = new Date()): BroadcastState {
  if (!b.isActive) return b.stoppedAt ? 'STOPPED' : 'ENDED';
  if (+new Date(b.startsAt) > +now) return 'SCHEDULED';
  if (b.endsAt && +new Date(b.endsAt) <= +now) return 'ENDED';
  return 'LIVE';
}
/**
 * Broadcast analytics covers broadcasts created in the last 12 months. Its
 * figures open the Broadcasts list with ?period=12m, which filters with the
 * same date, so each figure equals the list it opens.
 */
export const BROADCAST_ANALYTICS_PERIOD = '12m';
export function broadcastAnalyticsSince(now: Date = new Date()): Date {
  return new Date(now.getTime() - 365 * 86400000);
}

export const BROADCAST_STATE_LABEL: Record<BroadcastState, string> = { SCHEDULED: 'Scheduled', LIVE: 'Live', ENDED: 'Ended', STOPPED: 'Stopped' };

/** Who a broadcast is for, in words (lists, analytics, detail pages). */
export const AUDIENCE_LABEL: Record<string, string> = {
  ALL: 'Everyone', BRANCH: EDITION.multiBranch ? 'Branches' : 'Everyone at the workshop', DEPARTMENT: 'Departments', ROLE: 'Roles', CUSTOMERS_ALL: 'All customers', CUSTOMERS_SELECTED: 'Selected customers',
};

/** Customer broadcasts: shown on the customer portal (and emailed to customers) — never to staff. */
export const CUSTOMER_AUDIENCES = ['CUSTOMERS_ALL', 'CUSTOMERS_SELECTED'] as const;
export function isCustomerAudience(audience: string): boolean {
  return (CUSTOMER_AUDIENCES as readonly string[]).includes(audience);
}

/** Does this broadcast reach this member of staff? (Never a customer broadcast.) */
export function reaches(b: { audience: string; audienceIds: string[] }, u: { branchId: string | null; departmentId: string | null; roleSlugs: string[] }): boolean {
  if (b.audience === 'ALL') return true;
  if (b.audience === 'BRANCH') return Boolean(u.branchId && b.audienceIds.includes(u.branchId));
  if (b.audience === 'DEPARTMENT') return Boolean(u.departmentId && b.audienceIds.includes(u.departmentId));
  if (b.audience === 'ROLE') return u.roleSlugs.some((r) => b.audienceIds.includes(r));
  return false;
}

// ── API request records → readable activity ─────────────────────────────

const API_RESOURCE: Record<string, { one: string; page: string }> = {
  users: { one: 'User', page: '/users' }, roles: { one: 'Role', page: '/roles' }, permissions: { one: 'Permission', page: '/permissions' },
  // Structure items open where they are shown in version 1 (their separate editors are next version).
  branches: { one: 'Branch', page: '/branches' }, departments: { one: 'Department', page: '/branches' }, teams: { one: 'Team', page: '/organisation' },
  'business-units': { one: 'Business unit', page: '/organisation' }, organisations: { one: 'Organisation', page: '/organisation' },
  countries: { one: 'Country', page: '/organisation' }, states: { one: 'State', page: '/organisation' }, cities: { one: 'City', page: '/organisation' },
  settings: { one: 'Setting', page: '/settings' }, suppliers: { one: 'Supplier', page: '/audit-logs' }, documents: { one: 'Document', page: '/audit-logs' },
};
const VERB: Record<string, string> = { post: 'created', put: 'updated', patch: 'updated', delete: 'deleted' };

/** "api.patch" on "api:/users/:id" → "User updated" (links to Users).
 * Failed attempts and sign-in / technical endpoints are not activity. */
export function describeApiEntry(action: string, entityType: string): { title: string; url: string } | null {
  const m = /^api\.(post|put|patch|delete)$/.exec(action);
  if (!m) return null;
  const segment = entityType.replace(/^api:\/?/, '').split('/')[0] ?? '';
  const r = API_RESOURCE[segment];
  if (!r) return null;
  return { title: `${r.one} ${VERB[m[1]!]}`, url: r.page };
}
