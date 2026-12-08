# The Rock Foundation Automobile demo: sign in as anyone

The demo is a working copy of the Ota workshop that anyone can be shown
without touching a real customer: its own organisation,
**Rock Foundation Automobile (Demo)** (`rock-foundation-demo`), with its own Ota workshop,
kept apart from the real organisation (`rock-foundation`), which never
receives a demo record. Marked *Sample data*. It has a person for every
role (the Owner, business-wide, and the people of the **Ota Workshop**,
with every optional role switched on) plus two customer-portal sign-ins. Pick a row, sign in, and
the portal shows that person's own view: their menu, their dashboard and
nothing else.

Each row says what that person sees first, **three clicks** that show
their job, and what they **must not** be able to do — try it: the portal
answers *Access denied*. Every demo person is named by their role; no real
person's name is used anywhere in the demo.

*Generated from `apps/portal/lib/demo/people.ts` and `lib/demo/tour.ts`
by `npm run demo:tour-doc`. A test fails if this file and those two ever
differ, and checks every "must not" and every click against the
authorization catalogue; `e2e/demo-tour.spec.ts` signs in as every person
and proves each one in the browser.*

## Switching the demo on

The demo is made only when the platform owner asks for it — never by a
normal deploy:

1. **On the hosting (Vercel):** set `DEMO_STAFF_PASSWORD` (8 characters or
   more) under Settings → Environment Variables → Production, and redeploy.
   The production build makes the demo organisation, its people and
   sign-ins (`scripts/db-push-if-vercel.js`, right after the schema), and
   the first time only, the workshop's four months of records
   (`npm run demo:ensure`). A later deploy leaves what people did in the
   demo alone.
2. **From the portal:** the platform team (the Platform Administrator) opens
   the **demo console**: *Make the demo organisation*,
   then *Load / refresh the demo now*, or *Remove the demo records*. Typed
   words confirm each step; every step is audited.
3. **From a terminal:** `npm run demo:people` (the organisation and the
   sign-ins), `npm run demo:reset` (everything again as of now),
   `npm run demo:reset -- --remove` (the records out), `npm run demo:pulse`
   (today's working day).

`DEMO_ORG_SLUG` names a different demo organisation (default
`rock-foundation-demo`). The real organisation, or any organisation that
already holds its own customers or job cards, is refused. To switch the
demo off: *Not a demo* on the console (its sign-ins are switched off on the
spot), then take `DEMO_STAFF_PASSWORD` out of the environment.

## The 15-minute tour for the directors

Sign in as each person in turn (every address ends with
`@demo.rockfoundation.example.com`; the customer at the customer portal's sign-in page).

| Minutes | Sign in as | Open | Show |
|---|---|---|---|
| 0–1 | `chairman` | `/dashboard` | The Chairman’s view: the whole workshop, read-only; nothing to approve or change. Finance and stock stay in QuickBooks Desktop. |
| 1–2 | `gmd` | `/dashboard` | The owner dashboard: vehicles in the workshop, jobs by stage, decisions waiting, vehicles due for service. |
| 2–4 | `frontdesk` | `/workshop/customers` | A fleet vehicle checked in this morning: the company and its contact, the vehicle’s history, the Job Card opened as a service. |
| 4–6 | `tech.1` | `/workshop/job-cards` | Only their jobs. Open one: the diagnosis and the parts the job needs, listed with quantities and no prices. |
| 6–7 | `advisor` | `/workshop/job-cards` | Assigning a technician, starting the work, and the quality check before a vehicle is ready. |
| 7–8 | `gmd` | `/approvals` | Approvals in one place: closing a finished job and a cancellation. |
| 8–10 | `accounts` | `/workshop/ready-to-invoice` | Ready to invoice: finished jobs without a QuickBooks invoice number. Open one: the parts needed, then the QuickBooks estimate and invoice numbers typed in. The Job Card number goes in the QuickBooks Memo. |
| 10–11 | `frontdesk` | `/workshop/service-tracker` | The Service Tracker: who is due, who is overdue, the reminders already sent on WhatsApp or by email. |
| 11–12 | `gate` | `/security` | The gate: the released vehicle leaves against its gate pass; the vehicles still in the compound. |
| 12–13 | `customer.individual` | `/customer-portal` | The customer portal: her car’s job step by step, her appointments, the next service due. No amounts: the workshop sends estimates and invoices from QuickBooks. |
| 13–15 | `gmd` | `/audit-logs` | Control: every action in the audit trail, nothing deleted for good (the Recycle bin), each role only where it belongs; the money and stock pages answer Access denied. |

## The password

There is **one password for every demo sign-in**, and it is never written
down anywhere in the code or the documentation. It is whatever
`DEMO_STAFF_PASSWORD` is set to in the hosting environment, 8 characters
or more; the customer-portal sign-ins use `DEMO_CUSTOMER_PASSWORD` when
that is set and the staff password otherwise.

- **Not set:** no demo sign-ins exist at all. From a terminal:
  `npm run demo:people`.
- **Already made:** a later build changes nothing — not a password, not an
  account an administrator switched off. To set every demo password again
  (for example after a presentation), set `RESET_DEMO_PASSWORDS=yes` for
  one deploy and remove it; everyone signed in as a demo person is signed
  out.
- **Only the demo organisation** gets demo people: the one marked
  `isDemo` in `organisations`. A demo person found in any other
  organisation is switched off on the next run — never deleted.
- Every address ends with `@demo.rockfoundation.example.com`, a reserved name that is never
  routed: nothing is ever emailed to a demo person, and no real colleague
  can collide with one. Company contacts use example.com addresses. Phone
  numbers are on the 0800 000 range. Employee numbers start with `DEMO-`.
- Every run is audited (`demo.people_loaded`, with counts).

## The people

### The whole business (no branch)

| Sign in as | Role · employee no. | First view | Three clicks | Must not |
|---|---|---|---|---|
| `gmd@demo.rockfoundation.example.com` — GMD (Demo) | Group Managing Director · DEMO-BIZ-001 | The owner dashboard: vehicles in the workshop, jobs by stage, decisions waiting (closing and cancelling jobs), vehicles due for service. | 1. Workshop analytics (`/analytics`)<br>2. Ready to invoice (`/workshop/ready-to-invoice`)<br>3. Roles in use (`/roles`) | open the money pages (kept in QuickBooks) (`/money/statements`) |
| `chairman@demo.rockfoundation.example.com` — Chairman (Demo) | Chairman · DEMO-BIZ-002 | The whole workshop at a glance, read-only: vehicles in the workshop, jobs by stage, customers, the gate and the parts each job needs. Finance and stock are in QuickBooks. | 1. Job Cards (`/workshop/job-cards`)<br>2. Warranty and comebacks (`/warranty`)<br>3. Audit trail (`/audit-logs`) | manage users (`/users`)<br>change settings (`/settings`)<br>open the money pages (kept in QuickBooks) (`/money/statements`) |
| `admin@demo.rockfoundation.example.com` — Administrator (Demo) | Administrator · DEMO-BIZ-003 | The office side: staff records, customers and vehicles, and broadcasts to staff and customers. | 1. Staff (`/users`)<br>2. Customers (`/workshop/customers`)<br>3. Broadcasts (`/notifications/broadcasts`) | change roles and permissions (`/roles`)<br>open business analytics (`/analytics`)<br>change settings (`/settings`)<br>open the money pages (kept in QuickBooks) (`/money/statements`) |

### Ota Workshop

| Sign in as | Role · employee no. | First view | Three clicks | Must not |
|---|---|---|---|---|
| `frontdesk@demo.rockfoundation.example.com` — Front Desk (Demo) | Front Desk and Customer Care Officer · DEMO-OTA-001 | Today’s work: vehicles checked in, vehicles ready for collection, appointments, complaints to follow up. | 1. Customers (`/workshop/customers`)<br>2. Job Cards (`/workshop/job-cards`)<br>3. The Service Tracker: remind by WhatsApp or email (`/workshop/service-tracker`) | manage users (`/users`)<br>read the audit trail (`/audit-logs`)<br>open the money pages (kept in QuickBooks) (`/money/statements`) |
| `advisor@demo.rockfoundation.example.com` — Service Advisor (Demo) | Workshop Supervisor and Service Advisor · workshop · DEMO-OTA-002 | Only the jobs they supervise: inspect, list the parts needed, and check the work before the vehicle is ready. | 1. My job cards (`/workshop/job-cards`)<br>2. Notifications (`/notifications`)<br>3. My profile (`/profile`) | manage users (`/users`)<br>bring records in (Data Exchange) (`/data-exchange`)<br>open the parts store (kept in QuickBooks) (`/inventory`) |
| `tech.1@demo.rockfoundation.example.com` — Technician 1 (Demo) | Technician, Mechanical · mechanical · DEMO-OTA-003 | Their own jobs only, with what to do next on each. | 1. My job cards (`/workshop/job-cards`)<br>2. Notifications (`/notifications`)<br>3. My profile (`/profile`) | manage users (`/users`)<br>read the audit trail (`/audit-logs`)<br>bring records in (Data Exchange) (`/data-exchange`) |
| `tech.2@demo.rockfoundation.example.com` — Technician 2 (Demo) | Technician, Electrical and Diagnostics · electrical · DEMO-OTA-004 | A diagnostics job waiting for parts, with the parts it needs listed on the Job Card (no prices). | 1. My job cards (`/workshop/job-cards`)<br>2. Notifications (`/notifications`)<br>3. My profile (`/profile`) | manage users (`/users`)<br>open the parts store (kept in QuickBooks) (`/inventory`)<br>bring records in (Data Exchange) (`/data-exchange`) |
| `tech.3@demo.rockfoundation.example.com` — Technician 3 (Demo) | Technician, Body and Spraying · body-spray · DEMO-OTA-005 | Spraying in the booth: the panels and colour on the job card. | 1. My job cards (`/workshop/job-cards`)<br>2. Notifications (`/notifications`)<br>3. My profile (`/profile`) | manage users (`/users`)<br>read the audit trail (`/audit-logs`)<br>bring records in (Data Exchange) (`/data-exchange`) |
| `store@demo.rockfoundation.example.com` — Store Keeper (Demo) | Store Keeper · store · DEMO-OTA-006 | The parts store is kept in QuickBooks in this edition: the Store Keeper reads the Job Cards. | 1. Job Cards (`/workshop/job-cards`)<br>2. Notifications (`/notifications`)<br>3. My profile (`/profile`) | manage users (`/users`)<br>open the parts store (kept in QuickBooks) (`/inventory`)<br>bring records in (Data Exchange) (`/data-exchange`) |
| `accounts@demo.rockfoundation.example.com` — Accountant (Demo) | Accountant · DEMO-OTA-007 | Ready to invoice: finished Job Cards with no QuickBooks invoice number yet; the parts each open job needs; on each Job Card, the two QuickBooks numbers. | 1. Ready to invoice (`/workshop/ready-to-invoice`)<br>2. Parts needed (`/workshop/parts-needed`)<br>3. My profile (`/profile`) | manage users (`/users`)<br>change settings (`/settings`)<br>open the money pages (kept in QuickBooks) (`/money/statements`) |
| `gate@demo.rockfoundation.example.com` — Security (Demo) | Security, Main Gate · DEMO-OTA-008 | The gate: vehicles in the compound and vehicles released to leave. | 1. The gate (`/security`)<br>2. Vehicles inside (`/security/vehicles-inside`)<br>3. Vehicles (`/security/vehicles`) | manage users (`/users`)<br>see refunds (`/workshop/refunds`)<br>bring records in (Data Exchange) (`/data-exchange`) |

No login (cannot sign in):

- Apprentice Technician (Demo) — Apprentice Technician, Mechanical · mechanical · DEMO-OTA-009. No login: the desk picks them on a Job Card, marked “(no login)”, and records their steps for them with no reason asked.

### Customer portal

| Sign in as | Who | What to show |
|---|---|---|
| `customer.individual@demo.rockfoundation.example.com` | Adaeze Okonkwo | Her Toyota Corolla: the job in the workshop step by step, her appointments, last month’s service and the next service due. No amounts. |
| `customer.fleet@demo.rockfoundation.example.com` | Bolaji Haulage Services (fleet) | A fleet of Hilux, Hiace and Sienna vehicles: the job cards open today, each one’s progress, and the vehicles due for service. No amounts. |

## What each scenario shows

This edition is for the workshop's operations: finance and stock are kept in
QuickBooks Desktop, so the demo holds **no amount and no stock**. A money or
parts store address answers *Access denied* for everyone.

- **Fleets and private customers.** Invented fleet companies, each with a
  contact on the account and a handful of vehicles, and individuals with
  their own cars.
- **Service and repair, one Job Card.** Job Cards in every status today:
  checked in, in progress, waiting for parts, quality check, completed,
  ready for collection, closed, checked out and cancelled. No estimate,
  deposit or payment step: the work starts once the technician has accepted.
- **Parts needed.** Technicians and the advisor list what each job needs
  (part, quantity, note; no prices) for Accounts to price in QuickBooks.
- **QuickBooks numbers.** Finished jobs carry their QuickBooks estimate and
  invoice numbers; about five recent ones are still on **Ready to invoice**
  for Accounts.
- **The Service Tracker.** Vehicles due for service soon and overdue, with
  the reminders already sent; *Send on WhatsApp* or by email for the rest.
- **The gate and Support.** Vehicles released and leaving through the gate,
  support requests and a complaint.

## Every day after

The demo does not go stale: each Lagos day adds its own working day —
check-ins this morning (repairs and a service), yesterday's jobs moved on a
step (started with their parts listed, checked, completed, ready, collected
with their QuickBooks invoice number), and new support requests.
`DEMO_DAILY_ACTIVITY=off` stops it. The platform team reloads the whole
story from the **demo console**, or from a terminal with
`npm run demo:reset`.
