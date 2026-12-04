# Roles and access: what each person sees

The roles at Rock Foundation Automobile, what each one does, what it
approves and what it never sees. The rules live in code:
`apps/portal/lib/authz/catalogue.ts` (permissions, `ROLE_GRANTS`,
`OPTIONAL_ROLE_COVER`, the role descriptions), `lib/authz/navigation.ts`
(the menu) and each page's server-side guard. The Roles and Permissions pages
show the same descriptions to the Owner.

## This edition: operations only

Rock Foundation keeps **all finance and all stock in QuickBooks Desktop**.
EJO is for the workshop's operations: customers, vehicles, the front desk,
Job Cards, the workshop, the gate, scheduling and the customer portal.

Money and the parts store are switched off for everyone, the Owner included,
by one switch: `packages/utils/src/edition.ts`

```ts
export const EDITION = { money: false, inventory: false } as const;
```

Nothing is deleted: the tables, the models and any old records stay in the
database. Setting either value back to `true` switches that area on again
everywhere (staff portal, customer portal, Enyo, emails, WhatsApp, exports).

While they are off:

- **No amount is shown to anyone**: no price, cost, total, balance,
  deposit, discount, VAT, payment or refund, on any page, list, dashboard,
  printout, email, WhatsApp message, notification, search result, export or
  Enyo answer. The server leaves the amounts out before a page is built.
- **Every money and stock page is refused on the server.** Estimates,
  invoices, receipts, payments, refunds, credit notes, counter sales,
  statements, ageing, Business Analytics, the QuickBooks export pages,
  Settings → QuickBooks, the parts store, stock counts, goods received,
  parts requests and warranty claims to suppliers. A pasted link opens
  *Access denied*, which says the area is kept in QuickBooks. The menu
  offers none of them.
- **No money step in a Job Card.** After check-in the supervisor approves,
  a technician is assigned and accepts, the parts needed are listed, and the
  work starts; quality check, completed, ready for collection, the Owner's
  close and check-out follow, with no estimate, deposit or payment in
  between. A car wash starts at check-in.
- **Two links to QuickBooks on the Job Card** (see
  [QUICKBOOKS_IMPORT.md](QUICKBOOKS_IMPORT.md)):
  - *Parts needed*: plain lines (part, quantity, note), no price, written
    by the job's technician or supervisor.
  - *QuickBooks estimate no.* and *QuickBooks invoice no.*: entered and
    seen only by Accounts and the Owner.
- **Imports carry no amount.** The open job cards and job card history
  files are still loaded, but their amount columns (labour, parts, totals,
  deposits) are not offered, read or loaded, so no estimate or payment is
  created from a file.
- **Ready to invoice** (Workshop → Ready to invoice): Accounts' list of
  finished Job Cards with no QuickBooks invoice number yet. Job Card number,
  customer, vehicle and date finished; never an amount.

Three things hold for everyone:

- **Pasted links do not get round the menu.** Every page checks the
  permission on the server and sends people without it to *Access denied*;
  every server action checks again.
- **Nobody approves their own request**, and an import is never approved by
  the person who prepared it.
- **Notifications are personal.** The bell and the dashboard's *Needs your
  attention* list only steps waiting on that person.

## The roles

| Role | Always on? | Scope | What they do |
|---|---|---|---|
| **Owner / GMD** | Yes | Whole business | Sees and decides everything in the workshop: approves closing and cancelling jobs, manages staff, roles and settings, the Recycle bin, imports and the audit trail. Sees and fills in the QuickBooks numbers and the Ready to invoice list. |
| **Chairman** | Available | Whole business, read-only | Dashboards, the workshop, customers, the gate, the parts each job needs, the warranty report and the audit trail. Approves and changes nothing. |
| **Administrator** | Available | Whole business | Staff accounts, departments, business details and settings, announcements, the audit trail and the Recycle bin. No approvals; roles and permissions stay with the Owner. |
| **Front Desk / Customer Care** | Yes | The workshop | Receives vehicles and customers, registers customers and vehicles, opens Job Cards, keeps the customer informed (WhatsApp and email), hands vehicles back, appointments, complaints and follow-ups, the Support centre, imports and exports of lists. Covers the steps of any optional role that is off. |
| **Workshop Supervisor / Service Advisor** | Optional | The workshop | Accepts supervising a job, assigns technicians, inspects, lists the parts a job needs, starts the work and does the quality check. |
| **Technician** | Optional | Their own jobs | Sees only the jobs assigned to them; inspects, records the work and lists the parts the job needs. |
| **Store Keeper** | Optional | The workshop | The parts store is kept in QuickBooks in this edition: this role can read the Job Cards and the vehicles in the workshop, nothing more. Leave it off until the store is switched on. |
| **Accounts** | Optional | The workshop | Reads Job Cards and the parts each job needs, writes the estimate and the invoice in QuickBooks, fills in the two QuickBooks numbers on the Job Card, and works the Ready to invoice list. Nothing else. |
| **Security** | Optional | The workshop | The gate: vehicles in the compound, vehicles leaving, gate passes. |

The platform administrator (JusTech) is separate from these roles. It is
shown to the workshop as "Platform support" and is used for set-up and
support only. It is refused the money and stock pages like everyone else.

## Optional roles and who covers them

The Owner switches the optional roles on in **Settings → Roles**. The choice
is stored on the organisation (`optionalRoles`) and takes effect within a
minute.

While a role is **off**:

- people who hold it get nothing from it;
- **Front Desk takes over its steps**, so no step of the workshop is left
  without someone to do it (the QuickBooks numbers go to the Owner);
- the Owner can always do anything.

| Role switched off | Who then does its steps |
|---|---|
| Workshop Supervisor | Front Desk: supervise jobs, assign technicians, inspect, list parts needed |
| Technician | Front Desk: carry out the work, inspect, list parts needed |
| Store Keeper | Nothing to cover in this edition |
| Accounts | The Owner: QuickBooks numbers and Ready to invoice |
| Security | Front Desk: run the gate |

## Scopes

- **Whole business (ALL):** every branch of the organisation. The Owner and
  the Chairman.
- **The workshop (BRANCH):** the branch the person belongs to. Rock
  Foundation runs one workshop today (Ota), so this is everything in the
  workshop.
- **Their own jobs (ASSIGNED):** only Job Cards where they are the assigned
  technician or supervisor.

## Adding a permission to a role

The Owner may add a catalogue permission to a role on the Roles page. Roles
cannot be given a permission that is not in the catalogue, the platform-only
steps can never be granted to the organisation's roles, and a permission of a
switched-off area (money, the parts store) does nothing while it is off, even
if it is granted.

## Which pages each role sees

| Area | Owner | Front Desk | Supervisor | Technician | Accounts | Security |
|---|---|---|---|---|---|---|
| Dashboard, notifications, reminders, profile, Mail | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Workshop: Job Cards, vehicles, service tracker, scheduling | ✓ | ✓ | ✓ | own jobs | read | |
| Parts needed on a Job Card | ✓ | when covering | ✓ (writes) | own jobs (writes) | read | |
| QuickBooks numbers on a Job Card, Ready to invoice | ✓ | | | | ✓ | |
| Customers and the Support centre | ✓ | ✓ | read | | | |
| Gate | ✓ | | | | | ✓ |
| Data Exchange (imports) | ✓ | ✓ | | | | |
| Exports (no amount columns) | ✓ | ✓ | | | | |
| Staff, roles, settings, business details, audit, recycle bin, integrity | ✓ | | | | | |
| Money, QuickBooks export, Settings → QuickBooks, Business Analytics | Access denied for everyone ||||||
| Parts store, stock, goods received, parts requests, warranty claims | Access denied for everyone ||||||

The Store Keeper reads the workshop's Job Cards and vehicles, and nothing
else, in this edition. A switched-off optional role sees nothing from that
role; the cover above applies.

## How it is enforced and tested

- `lib/edition.ts` lists the permissions of each switchable area;
  `lib/authz/server.ts` refuses them for everyone while the area is off
  (`guardPage`, `authorize`, `allows`), and `guardModule` refuses the pages
  that belong to an area without one permission (printouts, refunds, parts
  requests). Money downloads (PDFs, statements, fleet reports, QuickBooks
  files) answer *not found*.
- The money read actions return nothing while Money is off, and
  `lib/money-off.ts` blanks every money field in what the customer pages,
  search and Enyo's tools return.
- Unit tests: `apps/portal/tests/` (authz, role-experience, roles-pending-enyo,
  job-card-ops, workshop-demo) and `apps/website/tests/customer-portal-operations-only.test.ts`.
- Browser tests: `apps/portal/e2e/operations-only.spec.ts` signs in as every
  role, types every money and stock address and expects *Access denied*,
  checks the everyday pages and the customer portal for amounts, and walks a
  Job Card through parts needed, the QuickBooks numbers and Ready to invoice.
