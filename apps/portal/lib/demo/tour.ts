/**
 * The demo role tour: for every demo sign-in (./people.ts), what they see
 * first, three clicks that show their job, and what they must NOT be able to
 * do — plus the 15-minute order for showing the directors. Pure data.
 *
 * Rock Foundation Automobile's screens: the Job Card (service and repair),
 * estimates, invoices and receipts, the Service Tracker, customers and fleet
 * accounts, the parts store, the gate, Support and Data Exchange.
 *
 * docs/DEMO.md is generated from this file and ./people.ts
 * (`npm run demo:tour-doc`); tests/demo-tour.test.ts checks every promise
 * here against the authorization catalogue (a "must not" page is refused by
 * the catalogue, a click on a protected page is granted), and
 * e2e/demo-tour.spec.ts signs in as each person and proves it in the browser.
 */
import { DEMO_DOMAIN } from './people';
import { financeOn } from '../modules';

export type TourLink = { label: string; href: string };
export type TourStop = { firstView: string; clicks: [TourLink, TourLink, TourLink]; mustNot: TourLink[] };

const L = (label: string, href: string): TourLink => ({ label, href });

// Must-not links are protected pages (lib/authz/page-areas.ts) the person's roles do not open.
const NO_USERS = L('manage users', '/users');
const NO_SETTINGS = L('change settings', '/settings');
const NO_AUDIT = L('read the audit trail', '/audit-logs');
const NO_ANALYTICS = L('open business analytics', '/analytics');
const NO_STRUCTURE = L('change the organisation’s structure', '/structure');
const NO_IMPORTS = L('bring records in (Data Exchange)', '/data-exchange');
const NO_ORGANISATION = L('change billing & tax and the organisation’s details', '/organisation');
const NO_REFUNDS = L('see refunds', '/workshop/refunds');
const NO_ROLES = L('change roles and permissions', '/roles');
const NO_MONEY = L('see what customers owe', '/money/statements');
const NO_QUICKBOOKS = L('export to QuickBooks', '/money/quickbooks');

const FULL_TOUR: Record<string, TourStop> = {
  // ── The whole business ──
  chairman: { firstView: 'The whole business at a glance, read-only: revenue against money collected, what customers owe, the workshop and the parts store with cost prices and profit.', clicks: [L('Business analytics', '/analytics'), L('What customers owe', '/money/statements'), L('Warranty and comebacks', '/warranty')], mustNot: [NO_USERS, NO_SETTINGS, NO_QUICKBOOKS] },
  admin: { firstView: 'The office side: staff accounts, departments, business details and settings, announcements and the audit trail.', clicks: [L('Staff', '/users'), L('Departments', '/structure'), L('Audit trail', '/audit-logs')], mustNot: [NO_ROLES, NO_ANALYTICS, NO_MONEY] },
  gmd: { firstView: 'The owner dashboard: vehicles in the workshop, revenue invoiced against collected, what customers owe, stock value and low stock, approvals waiting.', clicks: [L('Approvals', '/approvals'), L('Business analytics', '/analytics'), L('Roles in use', '/roles')], mustNot: [] },

  // ── Ota Workshop ──
  frontdesk: { firstView: 'Today’s work: vehicles checked in, estimates to send, vehicles ready for collection, complaints to follow up.', clicks: [L('Customers', '/workshop/customers'), L('Job Cards', '/workshop/job-cards'), L('The Service Tracker: remind by WhatsApp or email', '/workshop/service-tracker')], mustNot: [NO_USERS, NO_AUDIT, NO_ORGANISATION] },
  advisor: { firstView: 'Job cards to assign, inspect, check and pass through the quality check.', clicks: [L('Job Cards', '/workshop/job-cards'), L('Vehicles', '/workshop/vehicles'), L('Vehicles in custody', '/workshop/custody')], mustNot: [NO_USERS, NO_IMPORTS, NO_STRUCTURE] },
  'tech.1': { firstView: 'Their own jobs only, with what to do next on each.', clicks: [L('My job cards', '/workshop/job-cards'), L('Vehicles', '/workshop/vehicles'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_AUDIT, NO_IMPORTS] },
  'tech.2': { firstView: 'A diagnostics job waiting for parts; an estimate to write.', clicks: [L('My job cards', '/workshop/job-cards'), L('Parts requests', '/workshop/parts-requests'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_AUDIT, NO_IMPORTS] },
  'tech.3': { firstView: 'Spraying in the booth: the panels and colour on the job card.', clicks: [L('My job cards', '/workshop/job-cards'), L('Vehicles', '/workshop/vehicles'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_AUDIT, NO_IMPORTS] },
  store: { firstView: 'The parts store: 80 parts, low stock, counter sales, a stock count waiting for the Owner, goods received (without their cost).', clicks: [L('Parts', '/inventory/parts'), L('Counter sales', '/inventory/counter-sales'), L('Stock counts', '/inventory/stock-counts')], mustNot: [NO_USERS, NO_ANALYTICS, NO_IMPORTS] },
  accounts: { firstView: 'Money: what customers owe by age, payments today, credit notes, the fleet accounts on credit and the QuickBooks export.', clicks: [L('Statements and ageing', '/money/statements'), L('Credit notes', '/money/credit-notes'), L('QuickBooks export', '/money/quickbooks')], mustNot: [NO_USERS, NO_SETTINGS] },
  gate: { firstView: 'The gate: vehicles in the compound and vehicles released to leave.', clicks: [L('The gate', '/security'), L('Vehicles inside', '/security/vehicles-inside'), L('Vehicles', '/security/vehicles')], mustNot: [NO_USERS, NO_REFUNDS, NO_IMPORTS] },
};

// ── Operations only (finance and stock kept in QuickBooks Desktop) ──
const NO_MONEY_OPS = L('open the money pages (kept in QuickBooks)', '/money/statements');
const NO_STORE_OPS = L('open the parts store (kept in QuickBooks)', '/inventory');

const OPERATIONS_TOUR: Record<string, TourStop> = {
  // ── The whole business ──
  chairman: { firstView: 'The whole workshop at a glance, read-only: vehicles in the workshop, jobs by stage, customers, the gate and the parts each job needs. Finance and stock are in QuickBooks.', clicks: [L('Job Cards', '/workshop/job-cards'), L('Warranty and comebacks', '/warranty'), L('Audit trail', '/audit-logs')], mustNot: [NO_USERS, NO_SETTINGS, NO_MONEY_OPS] },
  admin: { firstView: 'The office side: staff records, customers and vehicles, and broadcasts to staff and customers.', clicks: [L('Staff', '/users'), L('Customers', '/workshop/customers'), L('Broadcasts', '/notifications/broadcasts')], mustNot: [NO_ROLES, NO_ANALYTICS, NO_SETTINGS, NO_MONEY_OPS] },
  gmd: { firstView: 'The owner dashboard: vehicles in the workshop, jobs by stage, decisions waiting (closing and cancelling jobs), vehicles due for service.', clicks: [L('Workshop analytics', '/analytics'), L('Ready to invoice', '/workshop/ready-to-invoice'), L('Roles in use', '/roles')], mustNot: [NO_MONEY_OPS] },

  // ── Ota Workshop ──
  frontdesk: { firstView: 'Today’s work: vehicles checked in, vehicles ready for collection, appointments, complaints to follow up.', clicks: [L('Customers', '/workshop/customers'), L('Job Cards', '/workshop/job-cards'), L('The Service Tracker: remind by WhatsApp or email', '/workshop/service-tracker')], mustNot: [NO_USERS, NO_AUDIT, NO_MONEY_OPS] },
  advisor: { firstView: 'Only the jobs they supervise: inspect, list the parts needed, and check the work before the vehicle is ready.', clicks: [L('My job cards', '/workshop/job-cards'), L('Notifications', '/notifications'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_IMPORTS, NO_STORE_OPS] },
  'tech.1': { firstView: 'Their own jobs only, with what to do next on each.', clicks: [L('My job cards', '/workshop/job-cards'), L('Notifications', '/notifications'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_AUDIT, NO_IMPORTS] },
  'tech.2': { firstView: 'A diagnostics job waiting for parts, with the parts it needs listed on the Job Card (no prices).', clicks: [L('My job cards', '/workshop/job-cards'), L('Notifications', '/notifications'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_STORE_OPS, NO_IMPORTS] },
  'tech.3': { firstView: 'Spraying in the booth: the panels and colour on the job card.', clicks: [L('My job cards', '/workshop/job-cards'), L('Notifications', '/notifications'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_AUDIT, NO_IMPORTS] },
  store: { firstView: 'The parts store is kept in QuickBooks in this edition: the Store Keeper reads the Job Cards.', clicks: [L('Job Cards', '/workshop/job-cards'), L('Notifications', '/notifications'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_STORE_OPS, NO_IMPORTS] },
  accounts: { firstView: 'Ready to invoice: finished Job Cards with no QuickBooks invoice number yet; the parts each open job needs; on each Job Card, the two QuickBooks numbers.', clicks: [L('Ready to invoice', '/workshop/ready-to-invoice'), L('Parts needed', '/workshop/parts-needed'), L('My profile', '/profile')], mustNot: [NO_USERS, NO_SETTINGS, NO_MONEY_OPS] },
  gate: { firstView: 'The gate: vehicles in the compound and vehicles released to leave.', clicks: [L('The gate', '/security'), L('Vehicles inside', '/security/vehicles-inside'), L('Vehicles', '/security/vehicles')], mustNot: [NO_USERS, NO_REFUNDS, NO_IMPORTS] },
};

const OPERATIONS_DIRECTOR_TOUR: { minute: string; as: string; show: string; href: string }[] = [
  { minute: '0–1', as: 'chairman', show: 'The Chairman’s view: the whole workshop, read-only; nothing to approve or change. Finance and stock stay in QuickBooks Desktop.', href: '/dashboard' },
  { minute: '1–2', as: 'gmd', show: 'The owner dashboard: vehicles in the workshop, jobs by stage, decisions waiting, vehicles due for service.', href: '/dashboard' },
  { minute: '2–4', as: 'frontdesk', show: 'A fleet vehicle checked in this morning: the company and its contact, the vehicle’s history, the Job Card opened as a service.', href: '/workshop/customers' },
  { minute: '4–6', as: 'tech.1', show: 'Only their jobs. Open one: the diagnosis and the parts the job needs, listed with quantities and no prices.', href: '/workshop/job-cards' },
  { minute: '6–7', as: 'advisor', show: 'Assigning a technician, starting the work, and the quality check before a vehicle is ready.', href: '/workshop/job-cards' },
  { minute: '7–8', as: 'gmd', show: 'Approvals in one place: closing a finished job and a cancellation.', href: '/approvals' },
  { minute: '8–10', as: 'accounts', show: 'Ready to invoice: finished jobs without a QuickBooks invoice number. Open one: the parts needed, then the QuickBooks estimate and invoice numbers typed in. The Job Card number goes in the QuickBooks Memo.', href: '/workshop/ready-to-invoice' },
  { minute: '10–11', as: 'frontdesk', show: 'The Service Tracker: who is due, who is overdue, the reminders already sent on WhatsApp or by email.', href: '/workshop/service-tracker' },
  { minute: '11–12', as: 'gate', show: 'The gate: the released vehicle leaves against its gate pass; the vehicles still in the compound.', href: '/security' },
  { minute: '12–13', as: 'customer.individual', show: 'The customer portal: her car’s job step by step, her appointments, the next service due. No amounts: the workshop sends estimates and invoices from QuickBooks.', href: '/customer-portal' },
  { minute: '13–15', as: 'gmd', show: 'Control: every action in the audit trail, nothing deleted for good (the Recycle bin), each role only where it belongs; the money and stock pages answer Access denied.', href: '/audit-logs' },
];


/** The tour stop for a demo sign-in. */
export const tourFor = (email: string): TourStop | undefined => TOUR[email.replace(`@${DEMO_DOMAIN}`, '')];

/** The 15-minute order for the directors: who to sign in as, what to show, in that order. */
const FULL_DIRECTOR_TOUR: { minute: string; as: string; show: string; href: string }[] = [
  { minute: '0–1', as: 'chairman', show: 'The Chairman’s view: the whole business, read-only, with cost prices and profit; nothing to approve or change.', href: '/analytics' },
  { minute: '1–2', as: 'gmd', show: 'The owner dashboard: vehicles in the workshop, revenue invoiced against collected, what customers owe, stock value and low stock.', href: '/dashboard' },
  { minute: '2–4', as: 'frontdesk', show: 'A fleet vehicle checked in this morning: the company on 30-day credit, the vehicle’s history, the Job Card opened as a service.', href: '/workshop/customers' },
  { minute: '4–6', as: 'tech.1', show: 'Only their jobs. Open one: the diagnosis and the estimate: labour, parts from the store and sundries, in naira.', href: '/workshop/job-cards' },
  { minute: '6–8', as: 'gmd', show: 'Approvals in one place: an estimate with a discount above 10% (the Owner’s final word, VAT fixed) and a cancellation.', href: '/approvals' },
  { minute: '8–9', as: 'frontdesk', show: 'The estimate sent to the customer on WhatsApp with its link; the answer by link, in the portal or by phone; the deposit for a private customer.', href: '/workshop/job-cards' },
  { minute: '9–10', as: 'store', show: 'The parts store: a counter sale with VAT, low stock, and a stock count waiting for the Owner (the Store Keeper never sees a cost).', href: '/inventory/counter-sales' },
  { minute: '10–11', as: 'accounts', show: 'Money: a fleet statement with what is owed by age, a credit note, and the QuickBooks export of the month.', href: '/money/statements' },
  { minute: '11–12', as: 'frontdesk', show: 'The Service Tracker: who is due, who is overdue, the reminders already sent on WhatsApp or by email.', href: '/workshop/service-tracker' },
  { minute: '12–13', as: 'gate', show: 'The gate: the released vehicle leaves against its gate pass; the vehicles still in the compound.', href: '/security' },
  { minute: '13–14', as: 'customer.individual', show: 'The customer portal: the estimate waiting for approval, last month’s invoice and receipt, the next service due.', href: '/customer-portal' },
  { minute: '14–15', as: 'gmd', show: 'Control: every action in the audit trail, nothing deleted for good (the Recycle bin), each role only where it belongs.', href: '/audit-logs' },
];

/** This edition's tour: the money and parts store stops only while they are switched on (lib/modules.ts). */
export const TOUR: Record<string, TourStop> = financeOn() ? FULL_TOUR : OPERATIONS_TOUR;
export const DIRECTOR_TOUR = financeOn() ? FULL_DIRECTOR_TOUR : OPERATIONS_DIRECTOR_TOUR;
