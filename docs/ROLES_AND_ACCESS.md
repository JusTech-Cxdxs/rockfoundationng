# Roles and access: what each person sees

The roles at Rock Foundation Automobile, what each one does, what it
approves and what it never sees. The rules live in code:
`apps/portal/lib/authz/catalogue.ts` (permissions, `ROLE_GRANTS`,
`OPTIONAL_ROLE_COVER`, the role descriptions), `lib/authz/routes.ts` (which
pages each role opens), `lib/authz/navigation.ts` (the menu) and each page's
server-side guard. The Roles and Permissions pages
show the same descriptions to the Owner.

## This edition: operations only, one workshop

Rock Foundation Automobile is **one workshop**. It keeps **all finance and all
stock in QuickBooks Desktop**, so EJO is for operations only: check-in, Job
Cards, the workshop, customers, vehicles, appointments, customer messages and
the customer portal (customers only follow the progress of their vehicle).

Everything is switched by one file, `packages/utils/src/edition.ts`:

```ts
export const EDITION = {
  money: false,            // finance stays in QuickBooks
  inventory: false,        // stock stays in QuickBooks
  multiBranch: false,      // one workshop: no headquarters, branches, regions or branch switching on screen
  platformSupportLimited: true, // the platform account sees the IT control room and system settings only
  simpleDepartments: true, // Workshop, Front Office, Accounts
};
```

Nothing is deleted: the tables, the models and any old records stay in the
database, and setting a value back to `true` switches that area on again.

- **No amount anywhere**, and every money and stock page is refused on the
  server for everyone, the Owner included (see *How it is enforced*).
- **One workshop.** No headquarters, branch, region, "all branches" filter or
  branch switcher is shown. Every record is filed under the one workshop
  automatically; no form asks for a branch. The branch tables and code stay,
  behind `multiBranch`.
- **Two links to QuickBooks on the Job Card** (see
  [QUICKBOOKS_IMPORT.md](QUICKBOOKS_IMPORT.md)): *Parts needed* (part,
  quantity, note, never a price) and the *QuickBooks estimate no.* and
  *QuickBooks invoice no.* (Accounts and the Owner only).

Three things hold for everyone:

- **Typing an address never gets round the menu.** The menu, every page, every
  server action and every API route read the same rules
  (`apps/portal/lib/authz/routes.ts` and `catalogue.ts`). A blocked page shows
  **"You don't have access to this page"**, never the page.
- **Nobody approves their own request**, and an import is never approved by
  the person who prepared it.
- **Notifications are personal.** Staff with a login and an email are
  notified about their own work; staff without a login get nothing.

## The roles: who sees what

| Role | On by default? | Sees |
|---|---|---|
| **Owner / GMD** | Yes | Everything, including Workshop Analytics and the IT control room. Gives Workshop Analytics to another person (on the person's staff page). The only one who deletes a staff member permanently. |
| **Administrator** | Yes | The workshop, customers, vehicles, staff records, departments' staff, the Recycle bin and broadcasts (staff and customers). Prepares imports (the Owner approves them). No analytics, IT control room or settings unless the Owner / GMD gives them. |
| **Front Desk** | Yes | Check-in, Job Cards (doing, approving or skipping any step on someone's behalf), customers, vehicles, appointments (Bookings), customer messages (Support centre, Mail). **Not** the IT control room, analytics, settings, staff management, the QuickBooks fields or the Parts needed list page. |
| **Accounts** | Yes | Ready to invoice, Parts needed, and the QuickBooks estimate and invoice numbers on a Job Card. Nothing else. |
| **Workshop Supervisor** | Off (Settings → Roles) | When on: only the jobs they supervise. |
| **Technician** | Off | When on: only the jobs they are on. |
| **Security** | Off | When on: the gate only. |
| **Chairman** | Off | Read-only overview, when given. |
| **Platform support (JusTech)** | – | The IT control room and system settings only. No workshop, customer or staff record; no step of the job flow needs it. |
| **Customers** (customer portal) | – | Their own vehicles and the progress of their jobs. |

The Store Keeper role is hidden while the parts store is off. The staff
calendar (Schedule: meeting rooms, aides) is the Owner / GMD's; Front Desk's
appointments are the customers' Bookings. A page of an area this edition
switches off (money, the parts store, warranty claims to suppliers) is closed
to everyone, the Owner included, and says it is kept in QuickBooks Desktop.

**Workshop Analytics for someone else:** the Owner / GMD opens the person's
staff page and switches on *Workshop analytics*. It gives them the
`analytics-access` role (analytics pages only); switching it off takes it away.

The full role × page table is generated from the rules by the browser test
`apps/portal/e2e/role-matrix.spec.ts`, which signs in as each role and opens
every page.

## The job flow

Check in → Inspection (optional: do it, or skip it with a reason) → Parts
needed → Work in progress → Ready for collection → Ready to invoice (Accounts
puts the QuickBooks invoice number) → Collected and closed.

- The Job Card shows the flow at the top, with the next step one tap away
  (`components/JobFlowPanel.tsx`, `lib/job-flow.ts`).
- **No approval step and no supervisor at check-in.** Supervisor and
  technician steps are off by default. When a job needs them, Front Desk picks
  them from the staff list on the Job Card (*Supervisor and technician
  (optional)*): anyone on the staff list, **with or without a login**, as on
  the paper job card. Nobody has to accept. (Check-in records the job as
  approved by the desk itself; that is not a supervisor's decision, so a Job
  Card opened by mistake can still go to the Recycle bin.)
- **Front Desk can do, approve or skip any step** on anyone's behalf in one
  tap. When the step belongs to someone **with a login**, Front Desk writes a
  short reason (3 to 300 characters) and the history reads, for example,
  *"Done by Front Desk on behalf of the Technician (Tunde Ade): on another
  job"*. For someone without a login no reason is asked; the history records
  *"Recorded at the desk (no login)"*.
- **Collected before the QuickBooks invoice number:** allowed, with a short
  reason (recorded as done for Accounts); the job stays on Accounts' Ready to
  invoice list until the number is put on.
- No step needs another person to log in, and none needs the platform account.
- Customers see clear progress in the portal: Checked in, Inspection, Work in
  progress, Ready for collection, Collected.

The server rules are in `lib/actions/workshop.ts` (`runJobFlowStep`,
`setJobPeople`) and `lib/workshop/on-behalf.ts`.

## Scopes

- **Whole business (ALL):** the Owner.
- **The workshop (BRANCH):** everything in the one workshop.
- **Their own jobs (ASSIGNED):** a supervisor or technician who logs in sees
  only the Job Cards they are on.

## Adding a permission to a role

The Owner may add a catalogue permission to a role on the Roles page. Roles
cannot be given a permission that is not in the catalogue, the platform-only
steps can never be granted to the organisation's roles, and a permission of a
switched-off area (money, the parts store) does nothing while it is off.

## Counts that open their lists

Every number on a dashboard or summary card that looks tappable opens the
matching filtered list, and the list's total equals the number (for example
*Jobs in the workshop* opens `/workshop/job-cards?stage=open`). The Job Cards
list filters (`?stage=`, `?date=…&from=…`, `?technician=`, `?supervisor=`,
`?openedBy=`) use the same definitions as the counts (`lib/job-flow.ts`).
A number that is not a list (an average, a rate) is shown as a plain tile.

## Staff

The Staff page (`/users`) and each person's page (`/users/<id>`) are for the
Owner / GMD and the Administrator. Every change is checked on the server and
written to the audit trail.

- **Every staff member has a staff record** (name, role, department, phone,
  employee ID) whether or not they have a login. *Give this person a login*
  is optional and separate. Staff without a login receive no notifications.
- **Departments:** Workshop, Front Office and Accounts; each staff record is
  in one.
- **Employee ID:** `RFA-0001`, `RFA-0002`, … issued by the server ("latest +
  1"; the database refuses a duplicate). Existing IDs are never changed. The
  Owner and the Administrator can correct an ID on the person's page.
- **Company email:** optional, separate from the sign-in email.
- **Switching a person off (and on):** the Owner and the Administrator, with a
  reason. The person is signed out at once. Nobody switches off their own
  account or the business's last active Owner.
- **Delete (to the Recycle bin):** the Owner and the Administrator, once the
  person is switched off. Nothing is removed from the database.
- **Delete permanently:** **only the Owner / GMD**, from the Recycle bin, by
  typing the person's email and a reason. Their personal details are erased;
  their name and employee ID stay on past Job Cards and the audit trail
  (`user.deleted_permanently`). Everyone else gets "Access denied. Only the
  Owner / GMD can delete a staff member permanently."
- **Message all staff** (or one department), by email, from Broadcasts: the
  Owner / GMD and the Administrator only. Everyone it is for who has a login
  is emailed.

The rules are in `apps/portal/lib/staff-rules.ts` and `lib/staff-ids.ts`
(unit tests: `apps/portal/tests/staff-records.test.ts`); the actions are in
`lib/actions/users-admin.ts` and `lib/actions/recycle-bin.ts`.

## How it is enforced and tested

- **Four places, one rule list.** The menu (`lib/authz/navigation.ts`) and
  every page (`guardRoute`) read `lib/authz/routes.ts`; server actions call
  `authorize`/`authorizeOnJobCard`; API routes check `allows` before
  answering. `lib/edition.ts` lists the permissions of each switched-off area
  and refuses them for everyone.
- `lib/money-off.ts` blanks every money field in what the customer pages,
  search and Enyo's tools return.
- Unit tests: `apps/portal/tests/` (authz, role-experience, staff-records,
  job-card-ops, demo-tour) and `apps/website/tests/`.
- Browser tests:
  - `e2e/role-matrix.spec.ts`: signs in as every role and the platform
    account, opens **every page**, and checks each is open or shows "You
    don't have access to this page" exactly as the rules say; the menu offers
    only pages the role may open.
  - `e2e/operations-only.spec.ts`: no amount anywhere, the job flow from
    check-in to collected (with reasons on someone's behalf and a technician
    with no login), Ready to invoice and the QuickBooks numbers.
  - `e2e/staff-broadcast.spec.ts`: Message all staff and Message a
    department, by email; refused for every other role.
