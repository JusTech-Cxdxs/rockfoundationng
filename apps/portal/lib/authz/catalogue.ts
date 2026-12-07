/**
 * EJO Authorization Catalogue (Rock Foundation Automobile edition).
 *
 * The one definition of what can be done in EJO, and the default grants per
 * role. Model: User → Role → Permission → Scope → Record → State → Action.
 *
 *  • Permissions are defined here, in reviewed code: a permission needs code
 *    that enforces it. Organisations can add grants in the database
 *    (RolePermission), but only for permissions defined here.
 *  • Scope says which records: ALL · BRANCH · DEPARTMENT · ASSIGNED · OWN.
 *  • `decide()` is a pure function used everywhere (pages, actions, search,
 *    exports, notifications, realtime, analytics), tested with allowed and
 *    denied cases.
 *  • State rules (who may move a record to its next stage) stay in each
 *    workflow action, which checks the current status atomically.
 *
 * Roles: the Owner / GMD and Front Desk are always on. Workshop Supervisor,
 * Technician, Store Keeper, Accounts and Security are optional, switched on in
 * Settings; while one is off its holders get nothing from it and Front Desk
 * covers its steps (OPTIONAL_ROLE_COVER), with the Owner able to do anything.
 */
import { EDITION } from '@ejo/utils/edition';
import { financeOn } from '../modules';

export type Scope = 'ALL' | 'BRANCH' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN';
const RANK: Record<Scope, number> = { OWN: 1, ASSIGNED: 2, DEPARTMENT: 3, BRANCH: 4, ALL: 5 };

export const PERMISSIONS = {
  // Administration
  // Billing, VAT and deposits are money settings: named only while money is on (EDITION.money).
  'admin.organisation.manage': { module: 'Administration', label: EDITION.money ? 'Manage the business details, billing, VAT and deposits' : 'Manage the business details printed on documents' },
  'admin.structure.manage': { module: 'Administration', label: 'Manage the workshop, its departments and teams' },
  'admin.users.manage': { module: 'Administration', label: 'Manage staff and give them roles' },
  'admin.roles.manage': { module: 'Administration', label: 'Manage roles and switch the optional roles on or off' },
  'admin.settings.manage': { module: 'Administration', label: 'Manage settings, branding, messages and modules' },
  'audit.view': { module: 'Administration', label: 'View the full audit trail' },
  'it.control_room.view': { module: 'Administration', label: 'Open the IT control room: sign-ins, errors, email delivery and access across the business (Owner / GMD)' },
  'admin.recycle_bin.manage': { module: 'Administration', label: 'Open the Recycle bin, restore records deleted by mistake, and delete such records' },
  'enyo.manage': { module: 'Administration', label: 'Manage Enyo (AI): switch features on or off and approve what it learns' },
  'dataexchange.import.run': { module: 'Data Exchange', label: 'Bring records in from Excel, CSV or QuickBooks files: upload a file, match its columns and check it (loading it needs a second person’s approval)' },
  'dataexchange.import.approve': { module: 'Data Exchange', label: 'Approve an import someone else prepared, load it, send it back, and undo a finished import' },
  'dataexchange.export.run': { module: 'Data Exchange', label: 'Export the lists they can open to Excel or CSV (what they see, with their filters; every export is recorded)' },
  'dataexchange.export.sensitive': { module: 'Data Exchange', label: EDITION.money ? 'Export files with customers’ contact details or payments' : 'Export files with customers’ contact details' },
  'integrity.review': { module: 'Administration', label: 'Review integrity alerts (unusual money, parts, gate and sign-in activity), never alerts about themselves' },
  // Analytics
  'analytics.business.view': { module: 'Analytics', label: 'View Business Analytics (revenue, cost, profit, cash)' },
  'analytics.inventory.view': { module: 'Analytics', label: 'View Inventory Analytics (stock value, fast and slow movers)' },
  'analytics.operations.view': { module: 'Analytics', label: 'View Workshop Analytics: jobs checked in and closed, how long each stage takes and where vehicles wait (no money). The Owner / GMD has it and can give it to others' },
  // Workshop
  'workshop.view': { module: 'Workshop', label: 'Open the Workshop' },
  'workshop.job_card.view': { module: 'Workshop', label: 'View Job Cards' },
  'workshop.job_card.create': { module: 'Workshop', label: 'Receive vehicles and open Job Cards (front desk)' },
  'workshop.customer.manage': { module: 'Workshop', label: 'Register customers and vehicles (front desk)' },
  'workshop.job.supervise': { module: 'Workshop', label: 'Accept or turn down supervising a job, as its assigned supervisor' },
  'workshop.estimate.approve': { module: 'Workshop', label: 'Check and approve estimates before the Owner, as the job’s supervisor' },
  'workshop.estimate.final_approve': { module: 'Workshop', label: 'Give final approval to estimates and discounts above the limit (Owner)' },
  'workshop.close.approve': { module: 'Workshop', label: 'Approve closing and cancelling jobs (Owner)' },
  'workshop.customer.notify': { module: 'Workshop', label: 'Send customers their updates and reminders (front desk)' },
  'workshop.technician.assign': { module: 'Workshop', label: 'Assign technicians to jobs' },
  'workshop.inspection.perform': { module: 'Workshop', label: 'Carry out vehicle inspections' },
  'workshop.estimate.edit': { module: 'Workshop', label: 'Prepare and submit estimates' },
  'workshop.job.work': { module: 'Workshop', label: 'Accept and carry out work' },
  'workshop.close.request': { module: 'Workshop', label: 'Ask for a job to be closed or cancelled' },
  'workshop.parts_needed.edit': { module: 'Workshop', label: 'List the parts a job needs (name, quantity and a note; no prices)' },
  'workshop.parts_needed.view': { module: 'Workshop', label: 'See the parts each job needs' },
  'workshop.quickbooks_ref.manage': { module: 'Workshop', label: 'See and fill in the QuickBooks estimate and invoice numbers on Job Cards, and the Ready to invoice list' },
  'store.prs.approve_hod': { module: 'Workshop', label: 'Parts requests: first approval, before the store' },
  'workshop.payment.record': { module: 'Money', label: 'Record payments and issue receipts' },
  'workshop.refund.record': { module: 'Money', label: 'Record refunds' },
  'money.credit_note.request': { module: 'Money', label: 'Ask for a credit note on an invoice (an overcharge, goodwill, a part returned)' },
  'money.credit_note.approve': { module: 'Money', label: 'Approve or decline credit notes (Owner)' },
  'money.statement.view': { module: 'Money', label: 'See what customers owe: statements and ageing' },
  'money.quickbooks.export': { module: 'Money', label: 'Export sales, payments, credit notes and refunds to QuickBooks, and set the QuickBooks account names' },
  'workshop.warranty.claims': { module: 'Workshop', label: 'Record faulty parts and claim them back from suppliers' },
  'workshop.warranty.report': { module: 'Workshop', label: EDITION.money ? 'See the warranty report: comebacks, warranty cost and supplier claims' : 'See the warranty report: comebacks and work done again under guarantee' },
  // Customers (CRM)
  'crm.view': { module: 'Customers', label: EDITION.money ? 'See customers, their pages, spend and history' : 'See customers, their pages and history' },
  'workshop.appointment.view': { module: 'Workshop', label: 'See the workshop bookings (appointments)' },
  'workshop.appointment.manage': { module: 'Workshop', label: 'Confirm, move and cancel bookings, and open the Job Card when the vehicle arrives (front desk)' },
  'money.takings.view': { module: 'Money', label: 'See takings: money received, payments by method, and what customers owe (no profit)' },
  'money.fleet_report.view': { module: 'Customers', label: 'Download fleet reports (a fleet customer\u2019s vehicles, jobs, spend and what is owed)' },
  'crm.manage': { module: 'Customers', label: 'Edit customers, their contacts, addresses, notes, tags and portal access' },
  'support.tickets.manage': { module: 'Customers', label: 'Work the Support centre: answer customers’ requests and complaints' },
  'support.manage': { module: 'Customers', label: 'Set up the Support centre: teams and their email addresses, who works them, opening hours, targets and how Enyo answers' },
  // Store
  'store.view': { module: 'Store', label: 'Open the Store: parts, stock and parts requests (selling prices only)' },
  'store.parts.manage': { module: 'Store', label: 'Manage parts, selling prices, stock levels and reorder levels' },
  'store.cost.view': { module: 'Store', label: 'See cost prices, margins, stock value and profit (Owner only by default)' },
  'store.matching': { module: 'Store', label: 'Match estimate parts to items in stock' },
  'sourcing.request': { module: 'Store', label: 'Raise parts requests on jobs' },
  'store.grn.record': { module: 'Store', label: 'Record goods received from suppliers' },
  'store.prs.release': { module: 'Store', label: 'Parts requests: approve, reserve and issue parts to the job' },
  'store.counter.sell': { module: 'Store', label: 'Sell parts over the counter (no Job Card) and take the payment' },
  'store.stock.count': { module: 'Store', label: 'Count the stock and send the differences for approval' },
  'store.stock.approve': { module: 'Store', label: 'Approve or reject stock count differences (Owner)' },
  // Gate
  'security.view': { module: 'Gate', label: 'Open the gate desk: vehicles in the compound and the gate log' },
  'security.gate.operate': { module: 'Gate', label: 'Let vehicles in and out and check gate passes' },
  // Notifications
  'notifications.broadcast.send': { module: 'Notifications', label: 'Send notices to staff and customers' },
  'mail.use': { module: 'Mail', label: 'Use Mail: connect a work mailbox and send and read email in EJO' },
  'schedule.view': { module: 'Scheduling', label: 'Keep a calendar and book appointments (own calendar, or as an aide)' },
  'schedule.manage': { module: 'Scheduling', label: 'Manage meeting rooms and aides, and book on any calendar' },
} as const;
export type PermissionKey = keyof typeof PERMISSIONS;
const ALL_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

/** Everyone signed in: nothing beyond what their roles give. */
const BASELINE: Partial<Record<PermissionKey, Scope>> = {};

const B = 'BRANCH' as const;
const A = 'ALL' as const;
/** Scheduling: one's own calendar (and those whose aide one is). */
const OWN = 'OWN' as const;
/** Assignment-based: only on the job where they are the assigned supervisor or technician. */
const MINE = 'ASSIGNED' as const;
/** Read-only view of the workshop, in their branch. */
const VIEW_WORKSHOP = { 'workshop.view': B, 'workshop.job_card.view': B } as const;

/** The roles that are always on, and the ones the Owner switches on in Settings → Roles. */
export const CORE_ROLES = ['owner', 'administrator', 'front-desk'] as const;
// The Chairman is kept, switched off by default like the workshop roles (the
// trial runs with the Owner / GMD, Administrator, Front Desk and Accounts).
export const OPTIONAL_ROLES = ['workshop-supervisor', 'technician', 'store-keeper', 'accounts', 'security', 'chairman'] as const;
/** Given by the Owner / GMD to one person at a time on their Staff page: Workshop Analytics, nothing else. */
export const ANALYTICS_ACCESS_ROLE = 'analytics-access';
export type OptionalRole = (typeof OPTIONAL_ROLES)[number];
export const isOptionalRole = (slug: string): slug is OptionalRole => (OPTIONAL_ROLES as readonly string[]).includes(slug);

/**
 * Default grants per role. Organisations can ADD grants on the Roles page;
 * these defaults are reviewed code.
 */
export const ROLE_GRANTS: Record<string, Partial<Record<PermissionKey, Scope>>> = {
  // The Owner / GMD sees and approves everything, and is the only role that
  // sees cost prices, margins and profit.
  owner: Object.fromEntries(ALL_KEYS.map((k) => [k, A])) as Record<PermissionKey, Scope>,
  // The Chairman: the whole business, read-only — dashboards, analytics,
  // money, the workshop, the store with its cost prices and profit, the
  // warranty report and the audit trail. Approves and changes nothing.
  // Analytics and the IT control room are the Owner / GMD's (who can give
  // analytics to someone else on their Staff page).
  chairman: {
    'workshop.view': A, 'workshop.job_card.view': A, 'crm.view': A, 'store.view': A, 'store.cost.view': A, 'security.view': A,
    'workshop.appointment.view': A,
    'money.statement.view': A, 'money.takings.view': A, 'money.fleet_report.view': A, 'workshop.warranty.report': A, 'audit.view': A,
    'schedule.view': A, 'workshop.parts_needed.view': A,
  },
  // The Administrator: the workshop (to look at), customers and vehicles,
  // staff records (and the Recycle bin they go to when deleted) and
  // broadcasts. No analytics, no IT control room, no settings, no business
  // details or departments, no audit trail: the Owner / GMD gives any of
  // those on the Roles page if needed. Never money or approvals.
  administrator: {
    'admin.users.manage': A, 'admin.recycle_bin.manage': A, 'notifications.broadcast.send': A, 'mail.use': A,
    'workshop.view': A, 'workshop.job_card.view': A, 'crm.view': A, 'crm.manage': A, 'workshop.customer.manage': A,
    // Prepares imports (staff, customers, vehicles from Excel); the Owner / GMD approves and loads them.
    'dataexchange.import.run': A,
  },
  // Front Desk / Customer Care: receives vehicles and customers, opens Job
  // Cards, prepares estimates and invoices, takes payments, sends messages,
  // and looks after complaints, follow-ups and appointments.
  'front-desk': {
    ...VIEW_WORKSHOP, 'workshop.job_card.create': B, 'workshop.customer.manage': B, 'workshop.customer.notify': B, 'workshop.close.request': B,
    'workshop.estimate.edit': B, 'workshop.payment.record': B, 'money.credit_note.request': B, 'money.statement.view': B,
    'crm.view': B, 'crm.manage': B, 'support.tickets.manage': B, 'store.view': B, 'store.counter.sell': B,
    'workshop.appointment.view': B, 'workshop.appointment.manage': B, 'money.fleet_report.view': B, 'mail.use': B,
    // No imports or exports, no staff calendar: check-in, job cards, customers,
    // vehicles, appointments and customer messages only.
    // Front Desk runs the whole job (lib/workshop/on-behalf.ts): it inspects
    // and lists the parts a job needs on any job in its branch, even while
    // the supervisor and technician roles are on. A step that is someone
    // else's asks for a reason and is recorded as done on their behalf.
    'workshop.inspection.perform': B, 'workshop.parts_needed.edit': B, 'workshop.parts_needed.view': B,
  },
  // Workshop Supervisor / Service Advisor (optional, off by default): only
  // the jobs they supervise — inspects, lists parts, does the quality check.
  'workshop-supervisor': {
    'workshop.view': B, 'workshop.job_card.view': MINE,
    'workshop.job.supervise': MINE, 'workshop.technician.assign': MINE, 'workshop.estimate.edit': MINE, 'workshop.estimate.approve': MINE,
    'workshop.inspection.perform': MINE, 'workshop.job.work': MINE, 'workshop.close.request': MINE, 'sourcing.request': MINE, 'store.prs.approve_hod': B,
    'workshop.parts_needed.edit': MINE,
  },
  // Technician: their own jobs only.
  technician: {
    'workshop.view': B, 'workshop.job_card.view': MINE,
    'workshop.job.work': MINE, 'workshop.estimate.edit': MINE, 'workshop.inspection.perform': MINE, 'sourcing.request': MINE,
    'workshop.parts_needed.edit': MINE,
  },
  // Store Keeper: parts, stock, goods received, issuing parts to jobs and counter sales. Selling prices, not costs.
  'store-keeper': {
    'store.view': B, ...VIEW_WORKSHOP, 'store.matching': B, 'store.parts.manage': B, 'store.grn.record': B, 'store.prs.release': B,
    'store.counter.sell': B, 'store.stock.count': B,
    'dataexchange.export.run': B, 'schedule.view': OWN,
  },
  // Accounts. In this operations-only edition finance lives in QuickBooks
  // Desktop: Accounts reads the Job Cards and the parts each job needs, fills
  // in the QuickBooks estimate and invoice numbers, and works the Ready to
  // invoice list. Nothing else. The money grants below belong to the Money
  // module (switched off in lib/modules.ts): they do nothing until it is
  // switched back on.
  accounts: {
    // Opens a Job Card from their lists (not the workshop board).
    'workshop.job_card.view': B, 'workshop.parts_needed.view': B, 'workshop.quickbooks_ref.manage': B,
    'workshop.payment.record': B, 'workshop.refund.record': B, 'money.credit_note.request': B, 'money.statement.view': B,
    'money.quickbooks.export': B, 'money.fleet_report.view': B, 'money.takings.view': B,
  },
  // Security: the gate.
  security: { 'security.view': B, 'security.gate.operate': B },
  // Workshop Analytics, given by the Owner / GMD to one person (their Staff page).
  [ANALYTICS_ACCESS_ROLE]: { 'analytics.operations.view': A, 'analytics.business.view': A },
};

/**
 * What Front Desk takes over while an optional role is switched off, so every
 * step of the workshop still has someone to do it (the Owner can do anything
 * anyway).
 */
export const OPTIONAL_ROLE_COVER: Record<OptionalRole, Partial<Record<PermissionKey, Scope>>> = {
  'workshop-supervisor': { 'workshop.job.supervise': B, 'workshop.technician.assign': B, 'workshop.estimate.approve': B, 'workshop.inspection.perform': B, 'sourcing.request': B, 'workshop.parts_needed.edit': B },
  technician: { 'workshop.job.work': B, 'workshop.inspection.perform': B, 'sourcing.request': B, 'workshop.parts_needed.edit': B },
  'store-keeper': { 'store.matching': B, 'store.parts.manage': B, 'store.grn.record': B, 'store.prs.release': B, 'store.stock.count': B },
  accounts: { 'workshop.refund.record': B }, // The QuickBooks numbers and Ready to invoice stay with the Owner (Accounts and the Owner only).
  security: { 'security.view': B, 'security.gate.operate': B },
  chairman: {},
};

/**
 * The roles that count for a person, given which optional roles the
 * organisation has switched on, and the grants Front Desk gains for the ones
 * that are off. Pure.
 */
export function effectiveRoles(roleSlugs: string[], enabledOptional: readonly string[]): { roleSlugs: string[]; cover: Partial<Record<PermissionKey, Scope>> } {
  const on = new Set(enabledOptional);
  const kept = roleSlugs.filter((r) => !isOptionalRole(r) || on.has(r));
  const cover: Partial<Record<PermissionKey, Scope>> = {};
  if (kept.includes('front-desk')) for (const r of OPTIONAL_ROLES) if (!on.has(r)) Object.assign(cover, OPTIONAL_ROLE_COVER[r]);
  return { roleSlugs: kept, cover };
}

/**
 * The platform support account (JusTech): the IT control room and the system
 * settings, nothing of the business itself (EDITION.platformSupportLimited).
 * With the setting off, the platform team reaches everything as before.
 */
export const PLATFORM_KEYS: PermissionKey[] = ['it.control_room.view', 'admin.settings.manage', 'admin.roles.manage', 'enyo.manage', 'support.manage'];
function platformScope(key: PermissionKey): Scope | null {
  if (!EDITION.platformSupportLimited) return 'ALL';
  return PLATFORM_KEYS.includes(key) ? 'ALL' : null;
}

/** Steps only the platform team may take — never grantable to organisation roles. */
export const PLATFORM_ONLY: string[] = [
  'Permanently remove items from the Recycle bin before their time runs out',
  'Override a Job Card status directly',
];

/** orgBranchIds: the branches of the person's OWN organisation — the tenant
 * fence. No scope (not even ALL) reaches a record in another organisation's
 * branch. Absent for the platform team (and for an account not yet placed
 * in an organisation, which sees nothing of substance anyway). */
export type Principal = { userId: string; isSuperAdmin: boolean; roleSlugs: string[]; branchId: string | null; departmentId: string | null; organisationId?: string | null; orgBranchIds?: string[]; extraGrants?: Partial<Record<PermissionKey, Scope>>;
  /** The branch lens: an organisation-wide viewer looking at ONE branch for now (lists and analytics). Narrows, never widens; never used to decide a permission. */
  lensBranchId?: string | null };

/** The permissions whose organisation-wide holders get the branch lens (headquarters roles). */
export const LENS_KEYS: PermissionKey[] = ['analytics.business.view', 'workshop.view', 'crm.view', 'store.view', 'security.view', 'admin.users.manage', 'audit.view'];

/** Does this person see the whole organisation in any area, so the branch lens applies? */
export function hasBranchLens(p: Principal): boolean {
  return p.isSuperAdmin || LENS_KEYS.some((k) => scopeFor(p, k) === 'ALL');
}
/** homeBranch: for approvals and money — a branch-scoped person must BELONG to
 * the record's branch (someone with no branch on their profile is refused,
 * not treated as organisation-wide). */
export type RecordContext = { branchId?: string | null; departmentId?: string | null; ownerIds?: (string | null | undefined)[]; assigneeIds?: (string | null | undefined)[]; homeBranch?: boolean };
export type Decision = { allowed: boolean; scope: Scope | null; reason: string };

/** The widest scope this person holds for a permission (null = none). */
export function scopeFor(p: Principal, key: PermissionKey): Scope | null {
  if (p.isSuperAdmin) return platformScope(key);
  let best: Scope | null = BASELINE[key] ?? null;
  const consider = (s?: Scope) => { if (s && (!best || RANK[s] > RANK[best])) best = s; };
  for (const slug of p.roleSlugs) consider(ROLE_GRANTS[slug]?.[key]);
  consider(p.extraGrants?.[key]);
  return best;
}

/** Allow or deny, with the reason — the single rule used everywhere. */
export function decide(p: Principal, key: PermissionKey, record?: RecordContext): Decision {
  if (!(key in PERMISSIONS)) return { allowed: false, scope: null, reason: `Unknown permission ${key}` };
  const scope = scopeFor(p, key);
  if (!scope) return { allowed: false, scope: null, reason: 'No role grants this permission' };
  // Tenant fence — before any scope, ALL included.
  if (record?.branchId && !p.isSuperAdmin && p.orgBranchIds && !p.orgBranchIds.includes(record.branchId)) {
    return { allowed: false, scope, reason: 'Outside your organisation' };
  }
  if (!record || scope === 'ALL') return { allowed: true, scope, reason: scope === 'ALL' ? 'Granted for everything' : 'Granted' };
  const me = p.userId;
  const owns = (record.ownerIds ?? []).includes(me);
  const assigned = owns || (record.assigneeIds ?? []).includes(me);
  // A person with no branch on their profile is not limited to one branch (organisation-wide staff).
  const inBranch = record.homeBranch ? Boolean(p.branchId) && (!record.branchId || record.branchId === p.branchId) : !p.branchId || !record.branchId || record.branchId === p.branchId;
  const inDept = !p.departmentId || !record.departmentId ? inBranch : record.departmentId === p.departmentId;
  const ok = scope === 'BRANCH' ? inBranch : scope === 'DEPARTMENT' ? inDept : scope === 'ASSIGNED' ? assigned : owns;
  return ok ? { allowed: true, scope, reason: `Within ${scope.toLowerCase()} scope` } : { allowed: false, scope, reason: `Outside ${scope.toLowerCase()} scope` };
}

/** Which permission each protected area of the portal needs. */
export const PAGE_PERMISSIONS: Record<string, PermissionKey> = {
  organisation: 'admin.organisation.manage', structure: 'admin.structure.manage', departments: 'admin.structure.manage', teams: 'admin.structure.manage',
  users: 'admin.users.manage', roles: 'admin.roles.manage', permissions: 'admin.roles.manage', settings: 'admin.settings.manage', branding: 'admin.settings.manage',
  'module-registry': 'admin.settings.manage', 'audit-logs': 'audit.view', 'recycle-bin': 'admin.recycle_bin.manage', analytics: 'analytics.operations.view', crm: 'crm.view',
  integrity: 'integrity.review',
};

/** How each role is named to people. */
export const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner / GMD', chairman: 'Chairman', administrator: 'Administrator', 'front-desk': 'Front Desk / Customer Care', 'workshop-supervisor': 'Workshop Supervisor / Service Advisor', technician: 'Technician',
  'store-keeper': 'Store Keeper', accounts: 'Accounts', security: 'Security', 'analytics-access': 'Analytics access',
};

/** How the platform team (the Platform Administrator role) is shown to an organisation's own people. */
export const PLATFORM_SUPPORT_LABEL = 'Platform support';

/** The role a person is shown with (their most senior one), e.g. "Ada Obi (Front Desk)". */
const ROLE_SENIORITY = ['chairman', 'owner', 'administrator', 'workshop-supervisor', 'accounts', 'front-desk', 'store-keeper', 'technician', 'security'];
export function primaryRoleLabel(slugs: string[], isSuperAdmin = false): string | null {
  if (isSuperAdmin) return 'Platform Administrator';
  const best = ROLE_SENIORITY.find((s) => slugs.includes(s)) ?? slugs[0];
  // The short form ("Owner", "Front Desk"): it is shown inside brackets after a name.
  return best ? ROLE_LABELS[best]?.replace(/\s*\/.*$/, '') ?? null : null;
}
/** The Owner sees the whole business rather than one desk. */
export const isOwnerRole = (slugs: string[]): boolean => slugs.includes('owner');
/** "Name (Role)", or "You (Role)" for the person reading. */
export function nameWithRole(name: string, slugs: string[], opts: { isSuperAdmin?: boolean; isMe?: boolean } = {}): string {
  const role = primaryRoleLabel(slugs, opts.isSuperAdmin);
  const who = opts.isMe ? 'You' : name;
  return role ? `${who} (${role})` : who;
}

/**
 * What each role is for, in plain words — shown on the Roles page so an
 * administrator understands a role before giving it to someone.
 */
const FULL_ROLE_DESCRIPTIONS: Record<string, string> = {
  owner: 'The Owner / GMD. Sees and approves everything: estimates (when set), discounts above the limit, cancellations, credit, release on credit and stock adjustments. The only role that sees cost prices, margins and profit. Always on.',
  chairman: 'Chairman. Sees the whole business, read-only: dashboards and analytics, money and what customers owe, the workshop, the store with its cost prices and profit, the warranty report and the audit trail. Approves and changes nothing. Always available; only the Owner gives it.',
  administrator: 'Administrator. Runs the office side: staff accounts, departments, business details and settings, announcements, the audit trail and the recycle bin. No money, no cost prices and no approvals; roles and permissions stay with the Owner. Always available; only the Owner gives it.',
  'front-desk': 'Front Desk / Customer Care. Receives vehicles and customers, opens Job Cards, prepares estimates and invoices, takes payments, sends WhatsApp and email messages, and handles appointments, complaints and follow-ups. Always on, and covers the steps of any optional role that is switched off.',
  'workshop-supervisor': 'Workshop Supervisor / Service Advisor (optional). Assigns technicians, inspects vehicles, checks estimates before the Owner and does the quality check before a vehicle is ready.',
  technician: 'Technician (optional). Sees and works only on the jobs assigned to them: inspects, records the work and raises parts requests.',
  'store-keeper': 'Store Keeper (optional). Runs the parts store: parts, stock, goods received (without their costs), issuing parts to jobs, counter sales and stock counts. Sees selling prices, not cost prices.',
  accounts: 'Accounts (optional). Records payments and refunds, follows credit and statements, and exports to QuickBooks.',
  security: 'Security (optional). Runs the gate: vehicles in and out of the compound and gate passes.',
  'analytics-access': 'Analytics. Given by the Owner / GMD to one person on their Staff page: the analytics pages, nothing else.',
};

/**
 * The same roles in the operations-only edition (Money and the parts store
 * switched off, lib/modules.ts): finance and stock live in QuickBooks Desktop.
 */
const OPERATIONS_ROLE_DESCRIPTIONS: Record<string, string> = {
  owner: 'The Owner / GMD. Sees and decides everything in the workshop: Workshop Analytics, the IT control room, staff, roles and settings, approving or closing any job, and the QuickBooks numbers on Job Cards. Gives Workshop Analytics to someone else from their Staff page. Finance and stock are kept in QuickBooks Desktop.',
  chairman: 'Chairman (optional, off by default). Sees the workshop, customers and the parts each job needs, read-only. Approves and changes nothing.',
  administrator: 'Administrator. Sees the workshop, customers and vehicles; keeps the staff records (adding staff, logins, departments, deleting to the Recycle bin) and sends broadcasts to staff and customers. No analytics, IT control room or settings unless the Owner / GMD gives them.',
  'front-desk': 'Front Desk / Customer Care. Checks vehicles in, opens and runs Job Cards (approving, doing or skipping any step on someone\'s behalf, with a reason), registers customers and vehicles, handles appointments and keeps customers informed. Always on.',
  'workshop-supervisor': 'Workshop Supervisor (optional, off by default). Sees only the jobs they supervise: inspects, lists the parts a job needs and checks the work before the vehicle is ready.',
  technician: 'Technician (optional, off by default). Sees and works only on the jobs assigned to them: inspects, records the work and lists the parts the job needs (no prices).',
  'store-keeper': 'Store Keeper (optional). The parts store is kept in QuickBooks in this edition: this role can read the Job Cards and the vehicles in the workshop, nothing more. Leave it off until the store is switched on.',
  accounts: 'Accounts. Sees the Ready to invoice list and the parts each job needs, and fills in the QuickBooks estimate and invoice numbers on the Job Card. Nothing else.',
  security: 'Security (optional, off by default). Runs the gate: vehicles in and out of the compound and gate passes.',
  'analytics-access': 'Workshop Analytics. Given by the Owner / GMD to one person on their Staff page: jobs checked in and closed, how long each stage takes and where vehicles wait. No money.',
};

/** What each role is for, in this edition's words (Roles, Permissions and Staff pages). */
export const ROLE_DESCRIPTIONS: Record<string, string> = financeOn() ? FULL_ROLE_DESCRIPTIONS : OPERATIONS_ROLE_DESCRIPTIONS;

/** Permissions that DECIDE something (approve, authorise, release, pay) —
 * listed separately on the Roles page and used for the Approvals menu. */
export const APPROVAL_PERMISSIONS: PermissionKey[] = [
  'workshop.job.supervise', 'workshop.estimate.approve', 'workshop.estimate.final_approve', 'workshop.close.approve', 'store.prs.approve_hod', 'store.prs.release',
  'money.credit_note.approve', 'store.stock.approve',
];

/** Pages and figures that show cost prices, margins, stock value and profit: the Owner only by default. */
export const STORE_COST_PERMISSIONS: PermissionKey[] = ['store.cost.view'];

/** How a scope reads to people. */
export const SCOPE_WORDS: Record<Scope, string> = {
  // Wording only: with one workshop (EDITION.multiBranch off) the branch is the workshop.
  ALL: 'everywhere in the organisation', BRANCH: EDITION.multiBranch ? 'in their branch' : 'in the workshop', DEPARTMENT: 'for their department', ASSIGNED: 'on work assigned to them', OWN: 'their own',
};
