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
| **Front Desk / Customer Care** | Yes | The workshop | Receives vehicles and customers, registers customers and vehicles, opens Job Cards, keeps the customer informed (WhatsApp and email), hands vehicles back, appointments, complaints and follow-ups, the Support centre, imports and exports of lists. **Runs the whole job**: can do or skip every workshop step, and closes the Job Card (no Owner approval while Money is off). Always sees the parts needed. Covers the steps of any optional role that is off. |
| **Workshop Supervisor / Service Advisor** | Optional | The workshop | Accepts supervising a job, assigns technicians, inspects, lists the parts a job needs, starts the work and does the quality check. |
| **Technician** | Optional | Their own jobs | Sees only the jobs assigned to them; inspects, records the work and lists the parts the job needs. |
| **Store Keeper** | Optional (hidden) | The workshop | The parts store is kept in QuickBooks in this edition, so the role has nothing to do: it is **not listed** in Settings → Roles or on the staff pages, and cannot be switched on, until the store is switched on again. |
| **Accounts** | Optional | The workshop | Reads Job Cards and the parts each job needs, writes the estimate and the invoice in QuickBooks, fills in the two QuickBooks numbers on the Job Card, and works the Ready to invoice list. Nothing else. |
| **Security** | Optional | The workshop | The gate: vehicles in the compound, vehicles leaving, gate passes. |

The platform administrator (JusTech) is separate from these roles. It is
shown to the workshop as "Platform support" and is used for set-up and
support only. It is refused the money and stock pages like everyone else.

## Optional roles and who covers them

The Owner switches the optional roles on in **Settings → Roles**. The choice
is stored on the organisation (`optionalRoles`) and takes effect within a
minute.

**For the trial** a new organisation starts with four roles on: the Owner/GMD,
the Administrator, Front Desk and Accounts (`DEFAULT_OPTIONAL_ROLES` in
`packages/utils/src/edition.ts`). The Workshop Supervisor, Technician and
Security roles start **off**; the Owner can switch each on later. The
Chairman role is available but given to nobody by default. The demo and the
browser-test organisations keep every role on.

While a role is **off**:

- people who hold it get nothing from it;
- **Front Desk takes over its steps**, so no step of the workshop is left
  without someone to do it (the QuickBooks numbers go to the Owner);
- the Owner can always do anything.

| Role switched off | Who then does its steps |
|---|---|
| Workshop Supervisor | Front Desk: supervise jobs, assign technicians, inspect, list parts needed, mark ready for collection |
| Technician | Front Desk: carry out the work, inspect, list parts needed |
| Store Keeper | Nothing to cover in this edition |
| Accounts | The Owner: QuickBooks numbers and Ready to invoice |
| Security | Front Desk: run the gate |

## Front Desk runs the whole job

Even with the Workshop Supervisor and Technician roles **on**, Front Desk
(and the Owner) can do or skip every step on any Job Card in their branch:
approve or reject it, change its supervisor, assign the technician, accept or
reject the assignment, start or skip the inspection, list the parts needed,
every status step (start the work, quality check, completed, ready for
collection, rework), close it and check the vehicle out.

- When the step belongs to someone else (the job's supervisor or
  technician), Front Desk is asked for a **short reason** (3 to 300
  characters). The Job Card history then reads, for example,
  *"Done by Front Desk on behalf of the Technician (Tunde Ade) — off sick
  today"*, and that person is emailed.
- A step that is Front Desk's own (it is the job's supervisor because the
  supervisor role is off, or checking the vehicle out) needs no reason.
- Skipping the inspection always needs a reason.
- **Closing**: while Money is off there is no payment to check, so Front Desk
  or the Owner presses **Close Job Card** on a job that is Ready for
  Collection. It is recorded as an approved close. A supervisor or technician
  can still press **Request close**; Front Desk then closes it.
- Supervisors and technicians get the emails about their jobs (assigned,
  approved, done on their behalf) and **do not have to log in**. One who logs
  in sees only their own jobs (a technician) or the workshop's jobs (a
  supervisor).
- No step of the job flow needs the platform administrator.

The rules are in `lib/workshop/on-behalf.ts` and
`lib/job-card-status-rules.ts` (`needsOnBehalf`); the server checks them in
`lib/actions/workshop.ts` and `lib/actions/vehicle-inspection.ts`.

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

## Staff

The Staff page (`/users`) and each person's page (`/users/<id>`) are for
whoever holds *Manage staff* (`admin.users.manage`): the Owner and the
Administrator. Every change below is checked on the server and written to the
audit trail.

- **Employee ID.** Every staff member has one, issued by the server when the
  account is made: `RFA-OTA-0007` (organisation, branch, running number) for
  someone in a branch, `RFA-0001` (the organisation's own running number) for
  someone with no branch. Numbers are "latest + 1", like Job Card numbers;
  the database refuses a duplicate and the next number is taken. Anyone still
  without an ID (older accounts, the seed) gets one when the Staff page opens.
  The Owner and the Administrator can correct an ID on the person's page:
  letters and digits with `-` `_` `/` `.`, 2 to 40 characters, never shared
  and never emptied.
- **Company email.** Optional, separate from the sign-in email. It must be an
  email address; leave it empty when the person has none. They always sign in
  with their sign-in email.
- **Switching a person off (and on).** The Owner and the Administrator can.
  The person is signed out everywhere at once and cannot sign in again until
  switched back on; nothing they did changes. Nobody can switch off their own
  account, the platform owner, or the business's last active Owner, and only
  an Owner switches another Owner off or on. A reason is required.
- **Deleting a person.** Only the platform administrator, and only once the
  account is switched off; the Owner and the Administrator do not see a
  Delete button. The person goes to the Recycle bin: hidden from Staff and
  unable to sign in, but never removed from the database, so Job Cards,
  approvals and the audit trail keep their name. Restoring from the Recycle
  bin brings the account back, switched off, with its roles.
- **Deleting a person permanently.** The second step, from the Recycle bin,
  for the platform administrator (the Platform support account) only; the
  Owner and the Administrator get *Access denied*. They type the person's
  email and a reason to confirm, and it cannot be undone. The sign-in email
  becomes an address that can never receive mail, and the company email,
  phone, photo, emergency contact, signature, staff documents, password,
  sessions, sign-in links, connected mailbox and Enyo's notes about them are
  erased. Their name and employee ID stay on past Job Cards, parts-needed
  lines, history and the audit trail. Who deleted them, when and why is in the
  audit trail (`user.deleted_permanently`) and on the Recycle bin entry. The
  Platform support account and the platform owner's account can never be
  deleted. The daily clean-up and "Remove for good" leave staff members in
  the bin alone: they leave it only this way. No money, stock or QuickBooks
  field is touched, so it works the same while Money and inventory are off.

The rules are in `apps/portal/lib/staff-rules.ts` and `lib/employee-id.ts`
(unit tests: `apps/portal/tests/staff-records.test.ts`); the actions are in
`lib/actions/users-admin.ts`, and the backfill of missing IDs, which the seed
and set-up scripts can also call, in `lib/staff-ids.ts`.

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
