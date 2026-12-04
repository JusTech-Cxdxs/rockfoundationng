# Setting up Rock Foundation Automobile's system

Step by step, from nothing to the first real Job Card. Allow about three hours
the first time. Secrets (passwords, keys, connection strings) go only into
the hosting settings or the private file in step 4, never into code, chat or
email.

The trial starts on **Monday 07/12/2026**. Everything below is done on
**Sunday 06/12/2026**, on a **new, empty database with no demo data**.

## Sunday 06/12/2026 at a glance

The trial week runs on the **free plans**: Supabase Free and Vercel Hobby.
§0 says what they lack. §11 is the move to Supabase Pro and Vercel Pro when
the workshop signs, with no data lost.

1. Create the database (§1).
2. Set the environment variables in the two Vercel projects (§2).
3. Apply the schema: deploy the staff portal, then the customer portal (§3).
4. Run the set-up script: Rock Foundation Automobile, the branch and the
   Owner (§4.1).
5. The Owner sets a password and signs in (§4.2), checks the business details
   and email (§4.3).
6. The Owner adds the other staff (§4.4) and checks the roles in use (§4.5).
7. Import the customers from QuickBooks Desktop (§9.1).
8. Scheduled jobs (§6), then the checks in §10.
9. Every evening of the trial: take a copy of the database (§0.1).

The custom addresses (`portal.rockfoundationng.com` and
`my.rockfoundationng.com`) can come later (§7); everything works on the
Vercel addresses until then.

## 0. The free plans for the trial week

Everything in this guide works on the free plans. What they lack, and what
to do about it:

**Supabase Free**

| What | On the free plan | What to do |
|---|---|---|
| Backups | **None.** Supabase keeps no daily backup of a free project, and none can be restored | Take your own copy every evening (§0.1) |
| Pausing | The project **pauses after 7 days without activity**. The portals then cannot reach the database and show errors | In daily use during the trial it does not pause. If it pauses later: Supabase dashboard → the project → **Restore project** (a few minutes). The data is kept while it is paused, for a limited time: Supabase shows how long on the paused project |
| Space | **500 MB** of database | Set `DATABASE_SPACE_LIMIT_MB="500"` (§2): EJO refuses an import that would not fit and pauses a load near the limit. The trial week and the QuickBooks customer list fit easily |
| Computer | The smallest size (shared processor, little memory) | Fine for a small team; a page can be slower at a busy moment |
| Support | Community only | — |

**Vercel Hobby**

| What | On Hobby | What to do |
|---|---|---|
| Use | Vercel's terms allow Hobby for **personal, non-commercial use** only. A workshop using the system is business use | Treat Hobby as a short trial and move to Pro as soon as the workshop signs (§11), or sooner if Vercel asks |
| Scheduled jobs | Vercel's own jobs run **once a day**, at a minute Vercel picks within the hour | The morning job (`0 7 * * *`, 07:00 UTC) runs between 08:00 and 08:59 Lagos time. The jobs that run every few minutes (Support centre, reminders) come from Supabase (§6), so Hobby does not limit them |
| People | One person on the account, no team members | Only the account holder sees deployments, logs and settings |
| Requests | A limit on how long one request may run | Every request in this system asks for 60 seconds or less, within Hobby's limit |
| Protection | Fewer firewall rules, shorter logs, no spending controls | Enough for a week; the Pro items in [OPERATIONS_CHECKLIST.md](OPERATIONS_CHECKLIST.md) §2 come with the move |
| Addresses | Custom domains work on Hobby | §7 is the same on both plans |

Plan limits change: on Sunday, check the figures above against
supabase.com/pricing and vercel.com/pricing (they could not be checked
from here when this was written).

### 0.1 A copy of the database every evening (Supabase Free has no backups)

On the set-up computer (§4.1), once:

1. Install the PostgreSQL client tools (`pg_dump`, `pg_restore`), the same
   major version as the database or newer (Supabase shows the version under
   **Project Settings → Infrastructure**).
2. Create a file named `.env.backup` in the `rockfoundationng` folder (never
   committed) with one line, the Session pooler string from §1:
   `DIRECT_URL="…"`.

Every evening after closing (and always before the upgrade in §11):

```bash
set -a; . ./.env.backup; set +a
pg_dump --format=custom --compress=9 --no-owner --no-privileges --dbname="$DIRECT_URL" --file="rf-$(date +%Y-%m-%d).dump"
```

Keep the `.dump` files on an encrypted disk or drive and nowhere public:
they hold customers' names, phone numbers and vehicles. Keep at least the
last seven.

To put a copy back (only into a **new, empty** database, never over the live
one), with that database's Session pooler string:

```bash
pg_restore --no-owner --no-privileges --exit-on-error --dbname="<the new database's DIRECT_URL>" rf-YYYY-MM-DD.dump
```

then point both Vercel projects' `DATABASE_URL` and `DIRECT_URL` at it and
redeploy. (The nightly encrypted copy to Cloudflare R2,
`.github/workflows/backup.yml`, does the same automatically once GitHub
Actions run on the account; see [DEPLOY.md](DEPLOY.md), "Backups".)

## 1. The database (Supabase)

1. Create a Supabase organisation for the workshop on the **Free** plan for
   the trial (§0; the move to Pro is §11 and keeps everything), and a **new
   project** in an EU region (Frankfurt is closest to Vercel's `fra1`). Keep the database password it shows in a
   password manager; you need it in the two connection strings below.
   A new project is an empty database: never reuse a database that held the
   demo or test data.
2. **Connect** (or **Project Settings → Database → Connection string**):
   - the **Transaction pooler** string (port 6543) becomes `DATABASE_URL`;
     add `?pgbouncer=true` at the end;
   - the **Session pooler** string (port 5432, `…pooler.supabase.com`)
     becomes `DIRECT_URL`. (The "Direct connection" `db.….supabase.co`
     address only works over IPv6, which Vercel's build machines and many
     office networks do not have.)
3. **Database → Settings → SSL Configuration**: enforce SSL.
4. **Project Settings → API**: note the project URL and the `anon` public key
   for `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   (instant updates; both are public by design).
5. **Database → Extensions**: enable `pg_cron` and `pg_net` (for §6).

No table is created by hand: §3 creates every table, turns row-level security
on for each one and closes the public API
([ARCHITECTURE.md](ARCHITECTURE.md), "Changing the database").

## 2. Vercel: the two apps and their settings

Create two Vercel projects from this repository. For the trial both are on
the **Hobby** plan (§0); the move to Pro is §11:

| Project | Root directory | Build | Address now | Address later (§7) |
|---|---|---|---|---|
| Staff portal | `apps/portal` | from `apps/portal/vercel.json` (`npm run vercel:portal`) | `https://<project>.vercel.app` | `https://portal.rockfoundationng.com` |
| Customer portal | `apps/website` | from `apps/website/vercel.json` (`npm run vercel:website`) | `https://<project>.vercel.app` | `https://my.rockfoundationng.com` |

Set the variables below in each project under **Settings → Environment
Variables**, for **Production**. Names only here; [.env.example](../.env.example)
has a note on each. Addresses are written `https://host`, with no slash at the
end. A production build checks them first (`scripts/vercel-preflight.js`) and
stops with a clear list when one is missing or wrong; the live site keeps
running on the previous version.

### Both projects

| Variable | Needed | What it is for |
|---|---|---|
| `DATABASE_URL` | yes | The Transaction pooler string (port 6543, ends `?pgbouncer=true`): every page reads the database through it |
| `DIRECT_URL` | yes | The Session pooler string (port 5432): schema changes at deploy |
| `BETTER_AUTH_SECRET` | yes | A long random secret (`openssl rand -base64 48`), **the same value in both projects**. Signs every sign-in |
| `NEXT_PUBLIC_PORTAL_URL` | yes | The staff portal's address (links in emails and print-outs, the "Employee login" link) |
| `NEXT_PUBLIC_WEBSITE_URL` | yes | The customer portal's address (customer links, estimate approval links) |
| `NEXT_PUBLIC_ORGANISATION_NAME` | yes | `Rock Foundation Automobile`, shown before anyone signs in |
| `NEXT_PUBLIC_SITE_TAGLINE` | recommended | `Trust your vehicle to the certified service experts.` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | yes | Outgoing email (welcome emails with the set-password link, password resets, customer messages). `SMTP_PASS` is accepted in place of `SMTP_PASSWORD` |
| `BETTER_AUTH_TRUSTED_ORIGINS` | during a move | Extra addresses people may sign in from, comma-separated: the old `vercel.app` address while the custom address takes over (§7) |
| `SERVER_ACTIONS_ALLOWED_ORIGINS` | rarely | Only if a proxy in front of the app changes the host name (comma-separated host names) |
| `PRISMA_CONNECTION_LIMIT`, `PRISMA_POOL_TIMEOUT` | optional | Database connections per server instance and how long to wait for one (defaults 10 and 20) |
| `ENYO_LLM_PROVIDER`, `ENYO_LLM_API_KEY` | for Enyo | The assistant (§8). Without them Enyo says "not switched on yet" and everything else works |
| `ENYO_LLM_MODEL`, `ENYO_LLM_FAST_MODEL`, `ENYO_LLM_PROVIDER_LABEL`, `ENYO_LLM_EFFORT`, `ENYO_LLM_FAST_EFFORT`, `ENYO_LLM_ROUTING`, `ENYO_LLM_FALLBACK_MODELS`, `ENYO_LLM_TIMEOUT_MS`, `ENYO_LLM_BASE_URL` | optional | Enyo's model settings ([ENYO.md](ENYO.md)) |
| `ENYO_WEB_LOOKUP`, `ENYO_FREE_WEB_SEARCH`, `SERPER_API_KEY` or `BRAVE_SEARCH_API_KEY` or `TAVILY_API_KEY` | optional | Enyo's general-knowledge look-ups |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_GRAPH_VERSION`, `WHATSAPP_TEMPLATE_LANGUAGE` | off until set | Automatic WhatsApp (§5a) |

### Staff portal only

| Variable | Needed | What it is for |
|---|---|---|
| `BETTER_AUTH_URL` | yes | The staff portal's own address; **the same as `NEXT_PUBLIC_PORTAL_URL`** |
| `CRON_SECRET` | yes | A long random secret the scheduled jobs send (§6) |
| `PLATFORM_OWNER_EMAIL` | recommended | The platform owner's account (JusTech): the same address as `SETUP_PLATFORM_EMAIL` in §4.1, so only that account can change itself. Also the default copy address for outgoing email (`MAIL_OBSERVER_BCC`) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | recommended | Instant updates on open screens (§1 step 4) |
| `DATABASE_SPACE_LIMIT_MB` | yes | The database plan's size in MB: **`500` for the trial on Supabase Free**, `8000` after the move to Pro (§11). Imports that would not fit are refused |
| `MAILBOX_ENCRYPTION_KEY` | for Mail and the Support centre | 32 random bytes, base64 (`openssl rand -base64 32`); encrypts connected mailboxes |
| `MAIL_OBSERVER_BCC` | optional | A copy of every outgoing email to these addresses, or `off` |
| `RECYCLE_BIN_DAYS` | optional | Days a deleted record can be restored (default 30) |
| `AUTH_SIGNIN_PER_MINUTE`, `AUTH_RESET_REQUESTS_PER_5_MIN` | optional | Sign-in limits per internet address (defaults 20 and 5) |
| `ENYO_REQUESTS_PER_MINUTE` | optional | Enyo questions per person per minute (default 20) |
| `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_REDIRECT_URI`, `QBO_TOKEN_KEY`, `QBO_ENVIRONMENT` | off until set | QuickBooks Online connection; not used with QuickBooks Desktop (§5b) |

### Customer portal only

| Variable | Needed | What it is for |
|---|---|---|
| `WEBSITE_ORGANISATION_SLUG` | yes | `rock-foundation`: the organisation this site belongs to (made by the set-up script) |
| `NEXT_PUBLIC_ORGANISATION_LEGAL_NAME` | recommended | `Rock Foundation Automobile Investment Ltd`, for the copyright line |
| `NEXT_PUBLIC_SITE_DESCRIPTION` | optional | The description search engines show |
| `NEXT_PUBLIC_CONTACT_ADDRESS`, `NEXT_PUBLIC_CONTACT_PHONE`, `NEXT_PUBLIC_CONTACT_EMAIL` | optional | Footer contact lines (the workshop's published details are used when not set) |
| `NEXT_PUBLIC_APP_SHORT_NAME` | optional | The name under the icon on a phone's home screen |
| `NEXT_PUBLIC_SOCIAL_FACEBOOK`, `NEXT_PUBLIC_SOCIAL_INSTAGRAM`, `NEXT_PUBLIC_SOCIAL_LINKEDIN`, `NEXT_PUBLIC_SOCIAL_X`, `NEXT_PUBLIC_SOCIAL_YOUTUBE` | optional | Footer social links (hidden when not set) |
| `CUSTOMER_SIGNIN_PER_MINUTE`, `CUSTOMER_RESET_REQUESTS_PER_5_MIN` | optional | Customer sign-in limits per address (defaults 20 and 5) |
| `ENYO_IP_HASH_KEY` | recommended with Enyo | A random secret used only to hash visitors' addresses for rate limits |
| `ENYO_CUSTOMER_PER_MINUTE`, `ENYO_PUBLIC_PER_MINUTE`, `ENYO_PUBLIC_PER_DAY`, `ENYO_PUBLIC_IP_PER_MINUTE`, `ENYO_PUBLIC_IP_PER_DAY` | optional | Enyo chat limits on the customer portal |

### Do NOT set these for the trial

| Variable | Why not |
|---|---|
| `MASTER_ADMIN_EMAIL`, `MASTER_ADMIN_PASSWORD`, `MASTER_ADMIN_NAME`, `RESET_MASTER_ADMIN_PASSWORD` | With them set, every staff portal build runs the old first-sign-in seed, which adds a platform administrator (and its own departments) to the organisation. The set-up script (§4.1) replaces it |
| `DEMO_STAFF_PASSWORD`, `DEMO_CUSTOMER_PASSWORD`, `DEMO_ORG_SLUG`, `RESET_DEMO_PASSWORDS`, `DEMO_RESET_CONFIRM`, `DEMO_LOAD`, `DEMO_DAILY_ACTIVITY`, `DEMO_STRICT` | With `DEMO_STAFF_PASSWORD` set, every build makes the demo organisation and its demo people. The set-up script refuses to run while any demo setting is present |
| `SETUP_OWNER_NAME`, `SETUP_OWNER_EMAIL`, `SETUP_PLATFORM_NAME`, `SETUP_PLATFORM_EMAIL`, `SETUP_BRANCH_*`, `SETUP_PORTAL_URL` | These belong only in the private file on the computer that runs the set-up script (§4.1), never in Vercel |
| `TEST_DATABASE_URL`, `MAILBOX_ALLOW_INSECURE`, `EXPORT_BLOCK_ROWS`, `EXPORT_PART_MAX_ROWS` | Tests only |

`NEXT_PUBLIC_*` values are read when the app is built: after changing one,
**redeploy** (Deployments → the latest → **Redeploy**).

## 3. Apply the schema (the first deploy)

This repository applies the schema with `prisma db push` during the staff
portal's **production** build (`scripts/db-push-if-vercel.js`); there are no
migration files. Never with data loss allowed: a change that would remove
data stops the build.

1. Deploy the **staff portal** (Deployments → **Redeploy**, or merge to
   `main`). Its build:
   1. checks the settings (`scripts/vercel-preflight.js`);
   2. pushes the schema to the database, creating every table;
   3. turns row-level security on for every table and closes the public API
      (`scripts/postdeploy/*.sql`);
   4. skips the old seed and the demo, because neither `MASTER_ADMIN_*` nor
      `DEMO_*` is set (the log says "Skipping" for both).
2. Deploy the **customer portal**.
3. Check `https://<staff portal>/api/health` and
   `https://<customer portal>/api/health` both answer `ok`. The staff portal
   has no one to sign in yet: that is the next step.

**Without Vercel** (or to apply the schema by hand from a computer, see §4.1
for the computer): with `DATABASE_URL` and `DIRECT_URL` loaded in the
terminal,

```bash
npx prisma db push --schema=packages/database/prisma/schema.prisma --skip-generate
npx prisma db execute --url "$DIRECT_URL" --file scripts/postdeploy/0001-rls-default-deny.sql
npx prisma db execute --url "$DIRECT_URL" --file scripts/postdeploy/0005-audit-log-append-only.sql
```

## 4. Set-up script, first sign-in, staff and roles

### 4.1 Run the set-up script

`npm run setup:production` (`apps/portal/scripts/setup-production.ts`)
creates, in **one transaction** (all or nothing):

- the organisation **Rock Foundation Automobile** (`rock-foundation`) with its
  published details (legal name, RC number, the Ota address, hotlines,
  website, VAT at 7.5%, service every 5,000 km or 6 months), branding, and the
  roles this edition starts with: **Owner / GMD, Administrator and Front Desk
  always on, Accounts on**; Workshop Supervisor, Technician, Store Keeper and
  Security **off**;
- its business unit (Automobile Services), Nigeria, the state and the city;
- **the one workshop** (default **Ota Workshop**; it is a branch row in the
  database, but no screen shows branches while `multiBranch` is off) with the
  simple departments **Workshop, Front Office and Accounts**;
- the roles, as the portal defines them, including **Analytics access** (the
  Owner / GMD gives it to a person to let them see Workshop Analytics);
- **one Owner account** (Owner / GMD role, the whole business, employee ID
  `RFA-0001`), with no usable password;
- when `SETUP_PLATFORM_EMAIL` and `SETUP_PLATFORM_NAME` are set, **one
  platform support account** for the platform team (JusTech), with no usable
  password. It holds the platform team's role, limited in this edition to the
  IT control room and system settings (no workshop, customer or staff
  record), and has no employee ID and no branch. The
  workshop sees it as **"Platform support"**: it is not on the Staff list or
  in Enyo's staff directory, its entries in the Job Card history, the audit
  trail and notifications read "Platform support", and nobody in the
  workshop can switch it off, change it or delete it;

and prints a **one-time link** for each account, with which that person
chooses their own password (it works once, for 72 hours). It creates **no
customers, vehicles, job cards, other staff or sample records**, and it never
reads, stores or prints a password. This is not the old `MASTER_ADMIN_*`
build seed, which stays off (§2, "Do NOT set these").

It **refuses, changing nothing**, when a variable is missing or wrong, when
any demo setting is present, when `SETUP_OWNER_PASSWORD` or
`SETUP_PLATFORM_PASSWORD` is set, when the schema has not been applied, or
when the database already has an organisation. (`--allow-existing` adds only what is missing to Rock
Foundation Automobile and never changes what is there; use it only if a run
was interrupted.)

**The computer.** Any computer with Node.js 24 and Git (a Mac, Linux, or
Windows with Git Bash), on a network you trust:

1. Get the code and install it:
   ```bash
   git clone <repository address> rockfoundationng
   cd rockfoundationng
   npm ci
   ```
2. Create a file named `.env.setup` in that folder (it is never committed)
   with these lines, each value in double quotes:

   | Name | Value |
   |---|---|
   | `DIRECT_URL` | the Session pooler string from §1 (port 5432) |
   | `SETUP_OWNER_NAME` | the Owner's full name, as it should appear in the portal |
   | `SETUP_OWNER_EMAIL` | the email address the Owner will sign in with |
   | `NEXT_PUBLIC_PORTAL_URL` | the staff portal's address today, e.g. `https://<project>.vercel.app` |
   | `SETUP_PLATFORM_EMAIL` | optional, with the next line: your own email address for the platform support account (not the Owner's) |
   | `SETUP_PLATFORM_NAME` | optional, with the line above: your full name (the workshop sees only "Platform support") |
   | `SETUP_BRANCH_NAME` | optional; default `Ota Workshop` |
   | `SETUP_BRANCH_ADDRESS` | optional; the branch's address (the business address prints on documents anyway) |
   | `SETUP_BRANCH_CODE`, `SETUP_BRANCH_CITY`, `SETUP_BRANCH_STATE` | optional; defaults `OTA`, `Ota`, `Ogun State` |

   For example (invented values; the connection string is left out on purpose):

   ```
   SETUP_OWNER_NAME="Chinedu Okafor"
   SETUP_OWNER_EMAIL="gmd@example.com"
   NEXT_PUBLIC_PORTAL_URL="https://rockfoundation-staff.vercel.app"
   SETUP_PLATFORM_EMAIL="support@example.com"
   SETUP_PLATFORM_NAME="Ngozi Eze"
   ```
3. Run:
   ```bash
   npm run setup:production -- --env-file .env.setup
   ```
   It prints what it created and the **set-your-password links**: first the
   Owner's, then (when asked for) the platform support account's. Give the
   Owner's link only to the Owner, in person or by a private message. Open
   the platform support link yourself and never pass it to the workshop. Each
   is a key to its account until it is used.
4. Delete `.env.setup` (it holds the database password).

Running it a second time is refused ("This database already has an
organisation"), so it can never make a second organisation.

**The link expired, or was lost?** Put the same file back and run
`npm run setup:production -- --env-file .env.setup --new-owner-link` (the
Owner) or `… --new-platform-link` (the platform support account): a new
link, the old one stops working, nothing else changes. Once email works,
either person can also use **Forgot password** on the sign-in page.

**The platform support account later?** If you left the two
`SETUP_PLATFORM_` lines out on Sunday, add them to the file and run
`npm run setup:production -- --env-file .env.setup --allow-existing`: it adds
only what is missing (here, that account and its link) and changes nothing
that is there. It makes only one platform support account; it refuses if
one with another address exists.

### 4.2 The Owner's first sign-in

1. The Owner opens the link, chooses a password (8 characters or more) and
   is taken to the sign-in page.
2. Sign in at `https://<staff portal>/login` with the Owner's email and that
   password.
3. Keep the password in a password manager; nobody else should know it.

### 4.3 Business details and email

1. **Business details** (`/organisation`): check the name, legal name,
   RC number, address, P.O. Box, hotlines and website. They print on every
   Job Card, document and email.
2. **Email**: sign out, use **Forgot password** on the sign-in page with the
   Owner's address, and check the email arrives (then sign in again).
   **Settings** shows sent and failed emails, with the reason. The welcome
   emails in 4.4 need email working (§5).
3. **Departments** (`/structure`): Workshop, Front Office and Accounts are
   there.
4. **Settings → Estimates, car wash and warranty** (`/settings/money`) and
   **Settings → Bookings**: the car wash prices, the guarantee per job type
   and the days and places for bookings.

### 4.4 Logins for the other staff

**Staff** (`/users`) → **Add staff member**, one person at a time:

1. **Who they are**: full name, phone and, if they will sign in, the work
   email. Every staff member gets a staff record; a login is optional
   (*Give this person a login*). People without a login can still be put on
   Job Cards as supervisor or technician, and get no notifications.
2. **Department**: Workshop, Front Office or Accounts (no branch is asked:
   everyone works in the one workshop).
3. **What they may do**: the role, for this trial **Administrator**, **Front
   Desk** or **Accounts**. Only the Owner can give the Owner / GMD role.
4. **Add**: the portal gives the employee ID (`RFA-0001`, `RFA-0002`, …;
   IDs already issued are never changed) and, for someone with a login,
   emails a welcome with a link to set their own password, valid 72 hours.
   No password is ever typed by you or emailed.

If the welcome email does not arrive, check the email list on **Settings**,
then use **Send the welcome email again** on the person's card (any earlier
link stops working).

### 4.5 Roles in use

**Settings → Roles in use** (`/roles`) shows the optional roles with an
**On** or **Off** label and a button **Switch … on** / **Switch … off**.

For the trial: **Accounts is on**; Workshop Supervisor, Technician and
Security are **off** (the Store Keeper is not offered while the parts store is
kept in QuickBooks). While a role is off, its holders get nothing from it and
Front Desk covers its steps. Supervisors and technicians do not need the role
or a login to be written on a Job Card: Front Desk picks them from the staff
list. Switch one on when there is a person for it; the
change takes effect within a minute
([ROLES_AND_ACCESS.md](ROLES_AND_ACCESS.md)).

## 5. Email

Use the workshop's own mail provider (for example Google Workspace or
Microsoft 365) or a sending service. Set `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER`, `SMTP_PASSWORD` and
`SMTP_FROM="Rock Foundation Automobile <no-reply@your-domain>"` in **both**
projects. Send yourself a password reset to check it. **Settings** shows
sent and failed emails for the last 7 days.

## 5a. WhatsApp

WhatsApp is how most customers want to hear from the workshop, so it works in
two ways.

### Send on WhatsApp: works with no set-up

Every customer email has a **Send on WhatsApp** button beside it. Press it,
then **Open WhatsApp**, and WhatsApp opens on your own phone or computer with
the same message written; you press send. A document (the estimate, invoice
or receipt) goes as a secure link to its PDF (`https://<staff portal>/d/…`),
which works for 30 days and opens nothing else. No WhatsApp account set-up is
needed for this.

### Automatic WhatsApp: every message, by itself

Once it is set up, every email the two apps send that has a WhatsApp version
also goes out on WhatsApp by itself, from the business number: the check-in
(saying what the visit is for: a service, spraying, a car wash…), work
started, the estimate **with its PDF**, the approval link and its reminders,
ready for collection, collected, the "How did we do?" rating link, the
**invoice with its PDF**, each **payment receipt with its PDF**, refunds,
service reminders, support and complaint replies and announcements. Staff get
the notices that matter on a phone: something waiting for their approval, a
job assigned to them, a vehicle released at the gate, a broadcast.
**docs/WHATSAPP_TEMPLATES.md** lists every message, when it is sent, and the
few that stay email-only (password and set-password links, for example) with
the reason. The **Send on WhatsApp** buttons stay; beside the estimate,
invoice and receipt ones a **Send now on WhatsApp** button appears.

It is **off** until all of these are done:

1. **A Meta Business account.** At business.facebook.com, create the business
   account for Rock Foundation Automobile Investment Ltd (or use the one you
   have) and complete **Business verification** with the CAC registration
   (RC 1772429). Meta limits an unverified business to a few conversations a
   day.
2. **Add WhatsApp.** At developers.facebook.com → **My Apps → Create app**
   (type *Business*), add the **WhatsApp** product and link it to the
   business account. This creates a **WhatsApp Business Account**.
3. **Register the business phone number.** WhatsApp Manager → **Phone
   numbers → Add phone number**: the number customers know (for example
   0803 304 9194), verified by SMS or a call, with the display name *Rock
   Foundation Automobile*. A number already on the WhatsApp Business app can
   be connected too (Meta calls it coexistence); replies then keep arriving in
   that app. The portal does not read WhatsApp replies, and each customer
   message ends "Call us on 0803 304 9194".
4. **A permanent token.** Business settings → **Users → System users → Add**
   (an *Admin* system user named, say, *EJO WhatsApp*). **Assign assets**: the
   app and the WhatsApp Business Account (full control). **Generate new
   token** for the app, expiry *Never*, with the permissions
   **whatsapp_business_messaging** and **whatsapp_business_management**.
   Paste it straight into Vercel (step 7), never into an email or chat.
5. **Note the two IDs.** WhatsApp Manager → **API setup** shows the **Phone
   number ID** and the **WhatsApp Business Account ID**.
6. **Create every template.** WhatsApp Manager → **Message templates →
   Create template**, one for each entry in **docs/WHATSAPP_TEMPLATES.md**,
   exactly as written there: the name (`rf_…`), the category, English, the
   header (*Document* where it says so; upload any sample PDF), the body word
   for word, the footer and the samples. Meta usually approves within minutes
   to a day; until then its messages fail quietly (the email still goes) and
   **Settings → WhatsApp** shows the template as pending.
7. **Set the settings in BOTH Vercel projects** (staff portal and customer
   portal) → Settings → Environment Variables, for Production:

   | Name | Value |
   | --- | --- |
   | `WHATSAPP_ACCESS_TOKEN` | the permanent token (step 4) |
   | `WHATSAPP_PHONE_NUMBER_ID` | the Phone number ID (step 5) |
   | `WHATSAPP_BUSINESS_ACCOUNT_ID` | the WhatsApp Business Account ID (step 5) |
   | `WHATSAPP_GRAPH_VERSION` | `v27.0` (or leave it out: that is the default) |
   | `WHATSAPP_TEMPLATE_LANGUAGE` | `en` (or leave it out), the language of the templates |

   Then **redeploy** both projects (Deployments → the latest → **Redeploy**).
8. **Check it.** Settings → **WhatsApp** shows *Automatic sending is on*,
   each template's approval, and **Send a test template**: send
   `rf_staff_update` to your own phone. Every message sent, failed or skipped
   is listed there (the number's last four digits only; kept 90 days).

**Customers must agree.** WhatsApp messages a business starts need the
customer's agreement (Meta's rules and the Nigeria Data Protection Act).
When a customer is registered, the box
**"The customer agrees to receive updates on WhatsApp"** is ticked once a
phone number is typed: ask them, and untick it if they say no. It is recorded with your name and the time. It can
be changed on the customer's page (**Edit details**) and by the customer in
the customer portal (**Profile → Notifications**). Customers brought in from
a spreadsheet stay off unless the file has a *WhatsApp updates* column saying
*Yes*. Messages go to the customer's WhatsApp number when one is recorded
(Customer care details), otherwise to their phone.

**Colleagues choose for themselves** on **My profile → WhatsApp notices**,
with their mobile number. Off until they do.

**Meta charges per message** it delivers (utility messages cost less than
marketing ones; the customer announcement is a marketing template). Add a
payment method in WhatsApp Manager → **Billing**. To stop all automatic
WhatsApp at once, remove `WHATSAPP_ACCESS_TOKEN` from both projects and
redeploy: the **Send on WhatsApp** buttons keep working.

## 5b. QuickBooks

QuickBooks Desktop is the accounting and stock system. In this edition
(operations only, `packages/utils/src/edition.ts`) EJO holds no amount and no
stock and sends nothing to QuickBooks: the Job Card number goes in the
QuickBooks Memo, and Accounts types the QuickBooks estimate and invoice
numbers on the Job Card. Nothing needs setting up on the server. The note for
the accountant is [QUICKBOOKS_IMPORT.md](QUICKBOOKS_IMPORT.md). Bringing the
QuickBooks customer list in is §9.1.

The rest of this section applies only if Money is switched on again.

The **QuickBooks Online connection** is optional and off until these are set
in the **portal** project (names only here; the values come from the Intuit
developer app, never in chat or code): `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`,
`QBO_REDIRECT_URI` (`https://<portal address>/api/quickbooks/callback`),
`QBO_TOKEN_KEY` (32 random bytes, base64) and `QBO_ENVIRONMENT` (`sandbox`
first, then `production`). Redeploy, then the Owner connects it in
**Settings → QuickBooks**.

## 6. Scheduled jobs

- **Vercel** runs the daily morning job by itself (`apps/portal/vercel.json`),
  sending `CRON_SECRET` automatically. On Hobby it runs once a day at a minute
  Vercel picks between 08:00 and 08:59 Lagos time; on Pro, at 08:00.
- **Supabase scheduler** runs the Support centre every few minutes. In
  Supabase → **Database → Extensions**, enable `pg_cron` and `pg_net`, then
  in the **SQL Editor** (replace `<staff portal>` with the staff portal's
  address, e.g. `portal.rockfoundationng.com` once §7 is done, and the secret):

```sql
SELECT cron.schedule('rf-support', '*/3 * * * *', $$
  SELECT net.http_get(
    url := 'https://<staff portal>/api/cron/support',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'),
    timeout_milliseconds := 60000);
$$);
SELECT cron.schedule('rf-support-enyo', '*/2 * * * *', $$
  SELECT net.http_get(
    url := 'https://<staff portal>/api/cron/support?step=enyo',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'),
    timeout_milliseconds := 60000);
$$);
-- Scheduled notices, access-changed emails and personal reminders.
SELECT cron.schedule('rf-reminders', '*/10 * * * *', $$
  SELECT net.http_get(
    url := 'https://<staff portal>/api/cron/reminders',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'),
    timeout_milliseconds := 60000);
$$);
```

Check with `SELECT status_code, created FROM net._http_response ORDER BY
created DESC LIMIT 5;` (200 is working; 401 means the secret does not match).
Each job's last run also shows on **Settings**. Running the same
`cron.schedule` again with the same job name replaces that job, so the same
SQL with the new address moves the jobs to a new address.

## 7. Custom addresses

Staff will use **`portal.rockfoundationng.com`** (the staff portal,
`apps/portal`) and customers **`my.rockfoundationng.com`** (the customer
portal, `apps/website`). Both apps take every address from their settings
(the variables below); nothing in the code names a `vercel.app` address, so a
custom address needs no code change. The main website `rockfoundationng.com`
is not touched.

### 7.1 Add each address in Vercel

1. Staff portal project → **Settings → Domains → Add** →
   `portal.rockfoundationng.com` → connect it to **Production**.
2. Customer portal project → **Settings → Domains → Add** →
   `my.rockfoundationng.com` → connect it to **Production**.

Vercel then shows, for each one, the DNS record it expects and the status
**Invalid Configuration** until the record exists.

### 7.2 The two DNS records (for the web person)

Whoever manages the DNS of `rockfoundationng.com` (the registrar or hosting
company's DNS page) adds exactly two records and changes nothing else (no
change to the main site, `www` or the email (MX) records):

| Type | Name (host) | Value (points to) | TTL |
|---|---|---|---|
| `CNAME` | `portal` | `cname.vercel-dns.com` | Auto, or 3600 |
| `CNAME` | `my` | `cname.vercel-dns.com` | Auto, or 3600 |

**Use the exact value Vercel shows** on the Domains page for each address in
7.1 (we could not check Vercel's current documentation when this was
written). For years it has been `cname.vercel-dns.com`; Vercel now often
shows a project-specific value instead, such as `xxxxxxxxxxxxxxxx.vercel-dns-017.com`.
Either works: copy what Vercel shows, letter for letter, without `https://`.
Some DNS pages want the full name (`portal.rockfoundationng.com`) instead of
`portal`; some add a dot at the end of the value: both are fine. If the domain
has **CAA** records, one must allow `letsencrypt.org` (Vercel's certificates).

Within minutes to a few hours, Vercel shows **Valid Configuration** and
issues the HTTPS certificate by itself.

### 7.3 Then change the settings and redeploy

Only once both addresses show **Valid Configuration**:

| Project | Variable | New value |
|---|---|---|
| Staff portal | `BETTER_AUTH_URL` | `https://portal.rockfoundationng.com` |
| Staff portal | `NEXT_PUBLIC_PORTAL_URL` | `https://portal.rockfoundationng.com` |
| Staff portal | `NEXT_PUBLIC_WEBSITE_URL` | `https://my.rockfoundationng.com` |
| Staff portal | `BETTER_AUTH_TRUSTED_ORIGINS` | the staff portal's old `https://<project>.vercel.app` address |
| Staff portal | `QBO_REDIRECT_URI` | only if QuickBooks Online is used: `https://portal.rockfoundationng.com/api/quickbooks/callback` (and the same in the Intuit app) |
| Customer portal | `NEXT_PUBLIC_WEBSITE_URL` | `https://my.rockfoundationng.com` |
| Customer portal | `NEXT_PUBLIC_PORTAL_URL` | `https://portal.rockfoundationng.com` |
| Customer portal | `BETTER_AUTH_TRUSTED_ORIGINS` | the customer portal's old `https://<project>.vercel.app` address |

1. **Redeploy both projects** (the `NEXT_PUBLIC_*` values are read at build
   time).
2. Run the scheduler SQL in §6 again with `portal.rockfoundationng.com`.
3. Check `https://portal.rockfoundationng.com/api/health` and
   `https://my.rockfoundationng.com/api/health` answer `ok`, sign in on both,
   and send yourself a password reset: its link must start with the new
   address.

From then on every new email, WhatsApp message, print-out and set-password
link uses the new addresses. Everyone signs in once more on the new address
(sign-ins are kept per address). Links sent earlier (welcome and
set-password links, estimate approval links) still open on the old
`vercel.app` address, and signing in there keeps working while that address
is listed in `BETTER_AUTH_TRUSTED_ORIGINS`. After two weeks, remove
`BETTER_AUTH_TRUSTED_ORIGINS` from both projects and redeploy.

## 8. Enyo (optional)

Create an API key at console.anthropic.com (billing on, a monthly spend
limit set) and put it in `ENYO_LLM_API_KEY`, with
`ENYO_LLM_PROVIDER="anthropic"`, in both projects. **Settings → Enyo** then
shows it switched on. Without a key, Enyo says "not switched on yet" and
everything else works. See [ENYO.md](ENYO.md).

## 9. Bringing in existing records

Bring the records in through **Data Exchange** (`/data-exchange`) in this
order: staff, customers, vehicles, then the Job Cards still open on the
go-live day. Details: [DATA_MIGRATION.md](DATA_MIGRATION.md). In this edition
money and stock stay in QuickBooks, so invoices, parts and opening stock are
not brought in.

Every import goes the same way, shown as steps at the top of the import:
**Upload → Match columns → Check → Approve → Load → Report**. Nothing in the
live records changes until a **second person** approves: the person who
prepares a file cannot approve it. Running the same file again adds nothing
twice, and a finished import can be undone.

### 9.1 Customers from QuickBooks Desktop

**Who:** Front Desk prepares the import; the **Owner** approves it.

**A. Export the customer list from QuickBooks Desktop** (on the computer
with QuickBooks):

1. Open **Customers → Customer Center**.
2. Above the list on the left, set **View** to **Active Customers** (people
   and companies you no longer serve stay out).
3. Click **Excel** (at the top of the Customer Center) → **Export Customer
   List**.
4. Choose **Create a comma separated values (.csv) file** → **Export**, and
   save it as, for example, `qb-customers-06-12-2026.csv`.
   (Or choose **Create new worksheet** and save the workbook as **Excel
   Workbook (.xlsx)**. Old `.xls` files are not accepted.)

The file has QuickBooks' own column names in the first row: *Customer,
Company, First Name, Last Name, Main Phone, Alt. Phone, Main Email, Bill to
1–4, Terms, Account No.* and others. **Do not rename or delete columns**:
Data Exchange recognises these names by itself.

**B. Look over the file before the upload** (open it, but do not save the CSV
from Excel: Excel can drop the leading 0 of phone numbers):

- If your QuickBooks list has **jobs under customers**, they come out as rows
  of their own (*Customer:Job*). Delete those rows in QuickBooks' Excel
  export or the workbook, or they come in as extra customers.
- Leave a missing email empty. Never type a made-up email: the email is how a
  customer signs in to the customer portal.
- Amounts in the file (*Balance*, *Credit Limit*) are not brought in: money
  stays in QuickBooks. *Terms* is kept on the customer as a tag.
- Customers come in with WhatsApp updates **off**, unless you add a column
  *WhatsApp updates* with *Yes* for the customers who have agreed.

**C. Import it in the staff portal** (Front Desk):

1. **Data Exchange** → on the **Customers** card, **Import customers**.
   (**Download the Excel template** there shows the columns, if you ever make
   a list by hand.)
2. **Upload**: choose the file. It is read in blocks; any size works.
3. **Match columns**: matched for you. Check that *Account No.* went to
   **Customer number**, *Customer* to **Name**, *Main Phone* to **Phone**,
   *Main Email* to **Email**, *Bill to 2 / 3 / 4* to **Address / City /
   State** and *Terms* to **Payment terms**. Tick **Save this matching for
   next time**.
4. **Check**: every row is checked and matched against the customers already
   in EJO (by customer number, then email, then phone). The result lists
   **Ready to load**, **Ready, with a note**, **Already there, or a possible
   duplicate** (never merged silently) and **Rejected**, each with the reason.
   Fix a rejected row in QuickBooks or the file and bring it in later with a
   new file.
5. **Send for approval** (it shows how many rows will load).

**D. Approve and load** (the Owner):

1. **Data Exchange** → the import waiting for approval → read the check
   result → **Approve** (or **Send back** with a reason).
2. **Start loading** (the person who prepared it or the Owner). It loads in
   blocks; **Pause** and **Resume** if needed.
3. **Report**: what was added, recognised and not added, with a downloadable
   report file. **Customers** now lists them.
4. Leave **Invite … to the customer portal** for later: it emails each
   customer a set-password link. Do it once the customer portal is on its own
   address (§7) and the front desk is ready for the questions.

Made a mistake? **Undo this import** removes exactly what it added, as long
as no work (a vehicle, a Job Card) has been recorded on those customers.

**From QuickBooks Online** (if ever needed): **Sales → Customers → Export
to Excel**; the same steps from C.

## 10. Before the first real Job Card (Monday 07/12/2026)

- Sign in as each kind of user once (Owner, Administrator, Front Desk,
  Accounts) and check what each sees.
- Customers: a few imported customers open with the right phone and email.
- The platform support account (if made) signs in, and the Owner's Staff
  list does not show it.
- Take the first evening copy of the database (§0.1) and check the file is
  there and not empty.
- Work through [OPERATIONS_CHECKLIST.md](OPERATIONS_CHECKLIST.md) (firewall,
  deployment protection, backups, MFA) and the drills in
  [RUNBOOKS.md](RUNBOOKS.md). On the free plans, the Pro-only items wait for
  §11.

## 11. Upgrade when they sign (Supabase Pro, Vercel Pro)

All the data is in the Supabase database; Vercel holds none. Supabase's
upgrade is **in place**: the same project, the same data, the same
connection strings. Nothing is copied or moved, so nothing is lost. Do it
after closing time.

**Supabase Free → Pro**

1. Take a copy of the database first (§0.1), and check the file is there.
2. Supabase → the workshop's organisation → **Billing** → change the plan to
   **Pro**, with the workshop's payment card.
3. Pro starts at a bigger computer size than Free. If Supabase moves the
   project to it, the database restarts: a minute or two when the portals
   cannot reach it. That is why after closing.
4. Nothing changes in Vercel: `DATABASE_URL` and `DIRECT_URL` stay the same.
5. Staff portal project → `DATABASE_SPACE_LIMIT_MB` → `8000` (Pro's included
   space), then **Redeploy** the staff portal.
6. The next day, **Database → Backups** shows the first daily backup (kept 7
   days). Point-in-time recovery is an add-on
   ([OPERATIONS_CHECKLIST.md](OPERATIONS_CHECKLIST.md), "Backups and
   restore"). Keep taking the evening copy until the nightly R2 copy runs.

If the project was made in your own Supabase organisation and the workshop
wants it in theirs: Project → **Settings → General → Transfer project**. The
project, its data and its connection strings stay the same (Supabase may ask
for the receiving organisation to be on Pro first).

**Vercel Hobby → Pro**

1. Upgrade the account to **Pro** (Vercel → **Settings → Billing**), or create
   a Pro team in the workshop's name and move both projects into it (each
   project → **Settings → General → Transfer Project**). A project keeps its
   settings, environment variables, domains and deployments when it moves.
2. Check both projects: **Settings → Environment Variables** are all there,
   **Settings → Domains** shows `portal.rockfoundationng.com` and
   `my.rockfoundationng.com` with **Valid Configuration** (if §7 is done).
3. **Redeploy** both projects, check `/api/health` answers `ok` on both, and
   sign in on both.
4. Then the Pro items in [OPERATIONS_CHECKLIST.md](OPERATIONS_CHECKLIST.md)
   §2 (spending limits, firewall rules, deployment protection), and add the
   workshop's people to the team if they should see the projects.

Afterwards the morning job runs at 08:00 Lagos time, and the free-plan rows
in §0 no longer apply.
