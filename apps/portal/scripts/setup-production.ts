/**
 * Sets up a new, EMPTY production database for real work:
 *
 *   npm run setup:production
 *   npm run setup:production -- --env-file .env.setup
 *
 * Creates, in one transaction: Rock Foundation Automobile (its business
 * details, branding and the optional roles this edition starts with:
 * Accounts on; Workshop Supervisor, Technician, Store Keeper and Security
 * off), its business unit, Nigeria / the state / the city, ONE workshop
 * branch with the standard departments, the roles, and ONE Owner account
 * with its employee ID. Then it prints a one-time link with which the Owner
 * chooses their own password (72 hours). No customers, vehicles, job cards,
 * other staff or sample records of any kind, and never a password: none is
 * read, stored or printed.
 *
 * Needs (names only; docs/SETUP.md):
 *   DIRECT_URL or DATABASE_URL   the database, its schema already applied
 *   SETUP_OWNER_NAME             the Owner's full name
 *   SETUP_OWNER_EMAIL            the email address the Owner signs in with
 *   NEXT_PUBLIC_PORTAL_URL       the staff portal's address (or SETUP_PORTAL_URL)
 * Optional: SETUP_BRANCH_NAME (default "Ota Workshop"), SETUP_BRANCH_CODE,
 *   SETUP_BRANCH_ADDRESS, SETUP_BRANCH_CITY (Ota), SETUP_BRANCH_STATE (Ogun State).
 * Optional, both or neither: SETUP_PLATFORM_EMAIL and SETUP_PLATFORM_NAME, for
 *   ONE platform support account (the platform team's role, shown to the
 *   workshop as "Platform support"), with its own one-time link. This is not
 *   the MASTER_ADMIN_* build seed, which stays off.
 *
 * Refuses, changing nothing, when: a variable is missing or wrong; any demo
 * setting is present; the database already has an organisation (unless
 * --allow-existing, which only adds what is missing to Rock Foundation
 * Automobile and never changes what is there); the schema is not applied.
 *
 *   --new-owner-link     only a fresh set-password link for the Owner (the
 *                        previous link stops working). Nothing else changes.
 *   --new-platform-link  the same for the platform support account.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Prisma, PrismaClient, type ModuleStatus } from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';
import { DEFAULT_OPTIONAL_ROLES } from '@ejo/utils/edition';
import { ANALYTICS_ACCESS_ROLE, CORE_ROLES, OPTIONAL_ROLES, PLATFORM_SUPPORT_LABEL, ROLE_DESCRIPTIONS, ROLE_LABELS } from '../lib/authz/catalogue';
import { platformModules } from '../lib/modules';
import { SYSTEM_DEPARTMENTS } from '../lib/structure-rules';
import { branchCode as derivedBranchCode } from '../lib/employee-id';
import { nextEmployeeIdIn } from '../lib/staff-ids';
import {
  PLATFORM_ROLE_DESCRIPTION, PLATFORM_ROLE_NAME, PLATFORM_ROLE_SLUG, SETUP_BRANDING, SETUP_ORG_NAME, SETUP_ORG_SLUG, SET_PASSWORD_LINK_HOURS,
  existingDataRefusal, lagosDateTime, organisationCreateData, readSetupEnv, setPasswordIdentifier, setPasswordUrl, setupFlags,
  type SetupPlan,
} from '../lib/setup/production-core';

/** A reason to stop; thrown inside the transaction so nothing is kept. */
class Refusal extends Error {}

const say = (line = '') => console.log(line);
const refuse = (message: string, code = 1): never => {
  console.error(`\nSet-up refused: ${message}\n`);
  process.exit(code);
};

type Tx = Prisma.TransactionClient;

/** A fresh one-time set-password link for this person; any earlier unused one stops working. */
async function issueLink(tx: Tx, userId: string, portalUrl: string): Promise<{ url: string; expiresAt: Date }> {
  await tx.verification.deleteMany({ where: { value: userId, identifier: { startsWith: 'reset-password:' } } });
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SET_PASSWORD_LINK_HOURS * 3600_000);
  await tx.verification.create({ data: { value: userId, identifier: setPasswordIdentifier(token), expiresAt } });
  return { url: setPasswordUrl(portalUrl, token), expiresAt };
}

/** The sign-in row, as the Staff page makes it: a password nobody knows until the person sets their own from the link. Returns whether it was missing. */
async function ensureCredential(tx: Tx, userId: string, unusableHash: string): Promise<boolean> {
  const account = await tx.account.findFirst({ where: { userId, providerId: 'credential' }, select: { id: true } });
  if (account) return false;
  await tx.account.create({ data: { userId, accountId: userId, providerId: 'credential', password: unusableHash } });
  return true;
}

/** Whether the person has signed in before (then no link is made: "Forgot password" or the --new-…-link options). */
async function hasSignedIn(tx: Tx, user: { id: string; lastLoginAt: Date | null }): Promise<boolean> {
  return Boolean(user.lastLoginAt) || (await tx.session.count({ where: { userId: user.id } })) > 0;
}

type Outcome = {
  organisation: { id: string; created: boolean; optionalRoles: string[] };
  branch: { name: string; created: boolean };
  departments: number;
  rolesCreated: number;
  owner: { id: string; created: boolean; employeeId: string | null; name: string };
  link: { url: string; expiresAt: Date } | null;
  platform: { name: string; email: string; created: boolean; link: { url: string; expiresAt: Date } | null } | null;
  notes: string[];
};

async function setUp(prisma: PrismaClient, plan: SetupPlan, unusableHash: string): Promise<Outcome> {
  return prisma.$transaction(async (tx) => {
    const notes: string[] = [];

    // The module registry, as this edition has it (lib/modules.ts). Rows that exist are left alone.
    for (const [i, m] of platformModules.entries()) {
      await tx.platformModule.upsert({ where: { key: m.key }, update: {}, create: { key: m.key, name: m.name, status: m.status as ModuleStatus, sortOrder: i, icon: m.icon ?? null } });
    }

    // Where the branch is.
    const nigeria = await tx.country.upsert({ where: { name: 'Nigeria' }, update: {}, create: { name: 'Nigeria', isoCode: 'NG' } });
    const state = await tx.state.upsert({ where: { countryId_name: { countryId: nigeria.id, name: plan.branchState } }, update: {}, create: { countryId: nigeria.id, name: plan.branchState } });
    const city = await tx.city.upsert({ where: { stateId_name: { stateId: state.id, name: plan.branchCity } }, update: {}, create: { stateId: state.id, name: plan.branchCity } });

    // The organisation.
    let org = await tx.organisation.findUnique({ where: { slug: SETUP_ORG_SLUG }, select: { id: true, optionalRoles: true } });
    const orgCreated = !org;
    if (!org) {
      org = await tx.organisation.create({ data: organisationCreateData(DEFAULT_OPTIONAL_ROLES), select: { id: true, optionalRoles: true } });
    } else if (JSON.stringify([...org.optionalRoles].sort()) !== JSON.stringify([...DEFAULT_OPTIONAL_ROLES].sort())) {
      notes.push(`The optional roles switched on are left as they are (${org.optionalRoles.join(', ') || 'none'}); change them in Settings → Roles.`);
    }
    await tx.branding.upsert({ where: { organisationId: org.id }, update: {}, create: { organisationId: org.id, ...SETUP_BRANDING } });

    const unit = await tx.businessUnit.upsert({
      where: { organisationId_slug: { organisationId: org.id, slug: 'automobile' } },
      update: {},
      create: { organisationId: org.id, name: 'Automobile Services', slug: 'automobile' },
    });
    await tx.countryLink.upsert({ where: { businessUnitId_countryId: { businessUnitId: unit.id, countryId: nigeria.id } }, update: {}, create: { businessUnitId: unit.id, countryId: nigeria.id } });

    // ONE branch: the one named, or a new one when the organisation has none.
    const branches = await tx.branch.findMany({ where: { businessUnit: { organisationId: org.id } }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
    let branch = branches.find((b) => b.name.toLowerCase() === plan.branchName.toLowerCase()) ?? null;
    const branchCreated = !branch;
    if (!branch) {
      if (branches.length) throw new Refusal(`${SETUP_ORG_NAME} already has ${branches.length === 1 ? 'a branch' : 'branches'} (${branches.map((b) => `"${b.name}"`).join(', ')}) but none named "${plan.branchName}". Set SETUP_BRANCH_NAME to the branch to use; a second branch is added in the portal (Departments), not here.`);
      branch = await tx.branch.create({
        data: { businessUnitId: unit.id, cityId: city.id, name: plan.branchName, code: plan.branchCode ?? derivedBranchCode(plan.branchName), type: 'WORKSHOP', address: plan.branchAddress },
        select: { id: true, name: true },
      });
    }
    // The workshop's standard departments for this edition (lib/structure-rules.ts), missing ones only.
    const departments = await tx.department.createMany({ data: SYSTEM_DEPARTMENTS.map((d) => ({ branchId: branch!.id, name: d.name, slug: d.slug })), skipDuplicates: true });

    // The roles (lib/authz/catalogue.ts): what each may do is defined in code; these rows are what people are given.
    let rolesCreated = 0;
    // Analytics access: the Owner / GMD gives it to whoever should see Workshop analytics.
    for (const slug of [...CORE_ROLES, ...OPTIONAL_ROLES, ANALYTICS_ACCESS_ROLE]) {
      const exists = await tx.role.findUnique({ where: { organisationId_slug: { organisationId: org.id, slug } }, select: { id: true } });
      if (exists) continue;
      await tx.role.create({ data: { organisationId: org.id, slug, name: ROLE_LABELS[slug] ?? slug, description: ROLE_DESCRIPTIONS[slug] ?? null, isSystem: true } });
      rolesCreated += 1;
    }
    const ownerRole = await tx.role.findUniqueOrThrow({ where: { organisationId_slug: { organisationId: org.id, slug: 'owner' } }, select: { id: true } });

    // The Owner: headquarters (no branch), like every Owner / GMD in the app, so they see the whole business.
    let owner = await tx.user.findUnique({ where: { email: plan.ownerEmail }, select: { id: true, organisationId: true, employeeId: true, fullName: true, lastLoginAt: true } });
    const ownerCreated = !owner;
    if (owner && owner.organisationId && owner.organisationId !== org.id) throw new Refusal(`${plan.ownerEmail} already belongs to another organisation; use the Owner's own address.`);
    if (!owner) {
      const employeeId = await nextEmployeeIdIn(tx, { organisationId: org.id });
      owner = await tx.user.create({
        data: { organisationId: org.id, branchId: null, accountType: 'EMPLOYEE', fullName: plan.ownerName, email: plan.ownerEmail, employeeId, emailVerified: true, isActive: true },
        select: { id: true, organisationId: true, employeeId: true, fullName: true, lastLoginAt: true },
      });
    } else {
      if (!owner.organisationId) await tx.user.update({ where: { id: owner.id }, data: { organisationId: org.id } });
      if (!owner.employeeId) {
        const employeeId = await nextEmployeeIdIn(tx, { organisationId: org.id });
        await tx.user.update({ where: { id: owner.id }, data: { employeeId } });
        owner = { ...owner, employeeId };
      }
      notes.push(`The Owner's account (${plan.ownerEmail}) already existed; its name and details were left as they are.`);
    }
    await tx.userRole.upsert({ where: { userId_roleId: { userId: owner.id, roleId: ownerRole.id } }, update: {}, create: { userId: owner.id, roleId: ownerRole.id } });
    const ownerAccountAdded = await ensureCredential(tx, owner.id, unusableHash);

    // The link, unless the Owner has already signed in (then "Forgot password" or --new-owner-link).
    const link = ownerCreated || ownerAccountAdded || !(await hasSignedIn(tx, owner)) ? await issueLink(tx, owner.id, plan.portalUrl) : null;
    if (!link) notes.push('The Owner has signed in before, so no set-password link was made. Use "Forgot password" on the sign-in page, or run again with --new-owner-link.');

    // The platform support account (SETUP_PLATFORM_*): ONE, for the platform team. It holds the platform
    // team's role (every permission), sits at headquarters with no employee ID, and the workshop sees it
    // as "Platform support" (left out of the Staff list and Enyo's directory). Never the MASTER_ADMIN_* seed.
    let platform: Outcome['platform'] = null;
    if (plan.platform) {
      const role = await tx.role.upsert({
        where: { organisationId_slug: { organisationId: org.id, slug: PLATFORM_ROLE_SLUG } },
        update: {},
        create: { organisationId: org.id, slug: PLATFORM_ROLE_SLUG, name: PLATFORM_ROLE_NAME, description: PLATFORM_ROLE_DESCRIPTION, isSystem: true, isSuperAdmin: true },
        select: { id: true, isSuperAdmin: true },
      });
      if (!role.isSuperAdmin) throw new Refusal(`${SETUP_ORG_NAME} has a role "${PLATFORM_ROLE_SLUG}" that is not the platform team's role.`);
      const fields = { id: true, organisationId: true, fullName: true, lastLoginAt: true, isActive: true } as const;
      let person = await tx.user.findUnique({ where: { email: plan.platform.email }, select: fields });
      if (person?.organisationId && person.organisationId !== org.id) throw new Refusal(`${plan.platform.email} already belongs to another organisation.`);
      if (person && person.id === owner.id) throw new Refusal('The platform support account cannot be the Owner\'s account.');
      const created = !person;
      if (!person) {
        // Only one: a second platform account is added by the platform team in the portal, not here.
        const others = await tx.user.findMany({ where: { organisationId: org.id, deletedAt: null, roles: { some: { role: { isSuperAdmin: true } } } }, select: { email: true } });
        if (others.length) throw new Refusal(`${SETUP_ORG_NAME} already has a platform support account (${others.map((o) => o.email).join(', ')}); the set-up makes only one. Set SETUP_PLATFORM_EMAIL to that address, or remove both SETUP_PLATFORM_ lines.`);
        person = await tx.user.create({
          data: { organisationId: org.id, branchId: null, accountType: 'ADMIN', fullName: plan.platform.name, email: plan.platform.email, emailVerified: true, isActive: true },
          select: fields,
        });
      } else {
        if (!person.organisationId) await tx.user.update({ where: { id: person.id }, data: { organisationId: org.id } });
        notes.push(`The platform support account (${plan.platform.email}) already existed; its name and details were left as they are.`);
        if (!person.isActive) notes.push('The platform support account is switched off; switch it on in the portal before using it.');
      }
      await tx.userRole.upsert({ where: { userId_roleId: { userId: person.id, roleId: role.id } }, update: {}, create: { userId: person.id, roleId: role.id } });
      const added = await ensureCredential(tx, person.id, unusableHash);
      const platformLink = created || added || !(await hasSignedIn(tx, person)) ? await issueLink(tx, person.id, plan.portalUrl) : null;
      if (!platformLink) notes.push('The platform support account has signed in before, so no link was made for it. Use "Forgot password", or run again with --new-platform-link.');
      platform = { name: person.fullName, email: plan.platform.email, created, link: platformLink };
    }

    await tx.auditLog.create({
      data: {
        organisationId: org.id,
        userId: null,
        action: 'organisation.set_up',
        entityType: 'Organisation',
        entityId: org.id,
        metadata: {
          by: 'npm run setup:production', organisationCreated: orgCreated, branch: branch.name, branchCreated, owner: plan.ownerEmail, ownerCreated, employeeId: owner.employeeId, optionalRoles: org.optionalRoles, setPasswordLink: link ? 'issued' : 'not issued',
          // Named as the workshop sees it; the address stays out of the organisation's own audit trail.
          platformSupport: platform ? (platform.created ? 'created' : 'already there') : 'not asked for',
          ...(platform ? { platformSupportLink: platform.link ? 'issued' : 'not issued' } : {}),
        },
      },
    });

    return {
      organisation: { id: org.id, created: orgCreated, optionalRoles: org.optionalRoles },
      branch: { name: branch.name, created: branchCreated },
      departments: departments.count,
      rolesCreated,
      owner: { id: owner.id, created: ownerCreated, employeeId: owner.employeeId, name: owner.fullName },
      link,
      platform,
      notes,
    };
  }, { maxWait: 15_000, timeout: 120_000 });
}

/** --new-owner-link: a fresh link for the Owner of the real organisation, nothing else. */
async function newOwnerLink(prisma: PrismaClient, plan: SetupPlan): Promise<void> {
  const result = await prisma.$transaction(async (tx) => {
    const owner = await tx.user.findFirst({
      where: { email: plan.ownerEmail, organisation: { slug: SETUP_ORG_SLUG }, roles: { some: { role: { slug: 'owner' } } } },
      select: { id: true, fullName: true, isActive: true },
    });
    if (!owner) throw new Refusal(`${plan.ownerEmail} is not the Owner of ${SETUP_ORG_NAME} in this database.`);
    if (!owner.isActive) throw new Refusal(`${plan.ownerEmail} is switched off; switch the account on first.`);
    const link = await issueLink(tx, owner.id, plan.portalUrl);
    await tx.auditLog.create({ data: { userId: null, action: 'user.set_password_link_issued', entityType: 'User', entityId: owner.id, metadata: { by: 'npm run setup:production -- --new-owner-link', person: owner.fullName } } });
    return { owner, link };
  });
  say(`A new set-password link for ${result.owner.fullName} (${plan.ownerEmail}). Any earlier link no longer works.`);
  printLink(result.link, 'owner');
}

/** --new-platform-link: a fresh link for the platform support account, nothing else. */
async function newPlatformLink(prisma: PrismaClient, plan: SetupPlan): Promise<void> {
  const email = plan.platform!.email;
  const result = await prisma.$transaction(async (tx) => {
    const person = await tx.user.findFirst({
      where: { email, organisation: { slug: SETUP_ORG_SLUG }, deletedAt: null, roles: { some: { role: { isSuperAdmin: true } } } },
      select: { id: true, fullName: true, isActive: true },
    });
    if (!person) throw new Refusal(`${email} is not the platform support account of ${SETUP_ORG_NAME} in this database.`);
    if (!person.isActive) throw new Refusal(`${email} is switched off; switch the account on first.`);
    const link = await issueLink(tx, person.id, plan.portalUrl);
    await tx.auditLog.create({ data: { userId: null, action: 'user.set_password_link_issued', entityType: 'User', entityId: person.id, metadata: { by: 'npm run setup:production -- --new-platform-link', person: PLATFORM_SUPPORT_LABEL } } });
    return { person, link };
  });
  say(`A new set-password link for the platform support account (${email}). Any earlier link no longer works.`);
  printLink(result.link, 'platform');
}

function printLink(link: { url: string; expiresAt: Date }, who: 'owner' | 'platform'): void {
  say();
  say(`  ${who === 'owner' ? 'The Owner\'s set-your-password link' : 'Platform support: your set-your-password link'} (works once, until ${lagosDateTime(link.expiresAt)} Lagos time):`);
  say();
  say(`  ${link.url}`);
  say();
  if (who === 'owner') {
    say('  Give it only to the Owner, in person or by a private message. It is a key to the');
    say('  account until it is used. If it expires, run this again with --new-owner-link, or');
    say('  use "Forgot password" on the sign-in page once email is set up.');
  } else {
    say('  This one is for you (the platform team): open it yourself and never pass it to the');
    say('  workshop. It is a key to an account that can do everything until it is used. If it');
    say('  expires, run this again with --new-platform-link, or use "Forgot password".');
  }
}

async function main(): Promise<void> {
  const flags = setupFlags(process.argv.slice(2));
  if (flags.unknown.length) refuse(`unknown option${flags.unknown.length === 1 ? '' : 's'}: ${flags.unknown.join(' ')}. Use --env-file <file>, --allow-existing, --new-owner-link or --new-platform-link.`, 2);
  if (flags.envFile) {
    if (!existsSync(flags.envFile)) refuse(`the file ${flags.envFile} does not exist.`, 2);
    process.loadEnvFile(flags.envFile);
  }

  const { plan, problems } = readSetupEnv(process.env, flags);
  if (!plan) refuse(`fix ${problems.length === 1 ? 'this' : 'these'} first (nothing was changed):\n${problems.map((p) => `  • ${p}`).join('\n')}`);
  const p = plan!;

  // The session connection when there is one: Supabase's transaction pooler is for the running app.
  const url = (process.env.DIRECT_URL || process.env.DATABASE_URL)!.trim();
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    let organisations: { slug: string; name: string; isDemo: boolean }[];
    try {
      organisations = await prisma.organisation.findMany({ select: { slug: true, name: true, isDemo: true }, orderBy: { createdAt: 'asc' } });
    } catch (err) {
      // Query errors carry `code`; a database that cannot be reached carries `errorCode`.
      const code = (err as { code?: string })?.code ?? (err as { errorCode?: string })?.errorCode;
      if (code === 'P2021' || code === 'P2022') refuse('the database has no tables yet (or an older schema). Apply the schema first: docs/SETUP.md, "Apply the schema".');
      if (code === 'P1000' || code === 'P1001' || code === 'P1003' || err instanceof Prisma.PrismaClientInitializationError) refuse(`the database could not be reached, or does not exist${code ? ` (${code})` : ''}. Check DIRECT_URL / DATABASE_URL.`);
      throw err;
    }
    const refusal = existingDataRefusal({ organisations }, flags);
    if (refusal) refuse(refusal);

    if (flags.newOwnerLink) {
      await newOwnerLink(prisma, p);
      return;
    }
    if (flags.newPlatformLink) {
      await newPlatformLink(prisma, p);
      return;
    }

    // Computed before the transaction (hashing is slow on purpose). Random, never shown, never stored anywhere else.
    const unusableHash = await hashPassword(randomBytes(32).toString('hex'));
    const r = await setUp(prisma, p, unusableHash);

    say();
    say(`${SETUP_ORG_NAME} is ${r.organisation.created ? 'set up' : 'complete (only what was missing was added)'}.`);
    say(`  Organisation       ${SETUP_ORG_NAME} (${SETUP_ORG_SLUG})${r.organisation.created ? '' : ', already there'}`);
    say(`  Optional roles on  ${r.organisation.optionalRoles.join(', ') || 'none'} (Owner/GMD, Administrator and Front Desk are always on)`);
    say(`  Workshop           ${r.branch.name}${r.branch.created ? '' : ', already there'} (${r.departments} department${r.departments === 1 ? '' : 's'} added)`);
    say(`  Roles added        ${r.rolesCreated}`);
    say(`  Owner              ${r.owner.name} <${p.ownerEmail}>, employee ID ${r.owner.employeeId ?? 'none'}${r.owner.created ? '' : ', already there'}`);
    if (r.platform) say(`  Platform support   ${r.platform.name} <${r.platform.email}>, shown to the workshop as "${PLATFORM_SUPPORT_LABEL}"${r.platform.created ? '' : ', already there'}`);
    else say('  Platform support   not asked for (SETUP_PLATFORM_EMAIL and SETUP_PLATFORM_NAME not set)');
    say('  No customers, vehicles, job cards, other staff or sample records were created.');
    for (const n of r.notes) say(`  Note: ${n}`);
    if (r.link) printLink(r.link, 'owner');
    if (r.platform?.link) printLink(r.platform.link, 'platform');
    say();
    say(`Then the Owner signs in at ${p.portalUrl}/login with ${p.ownerEmail} and the password they chose.`);
  } catch (err) {
    if (err instanceof Refusal) refuse(`${err.message} Nothing was changed.`);
    throw err;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  // The error's own words only: never the environment, which holds the database password.
  console.error(`Set-up failed: ${err instanceof Error ? err.message : String(err)}\nNothing was changed (the set-up runs in one transaction).`);
  process.exit(1);
});
