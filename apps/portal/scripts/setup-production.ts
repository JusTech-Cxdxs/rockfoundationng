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
 *
 * Refuses, changing nothing, when: a variable is missing or wrong; any demo
 * setting is present; the database already has an organisation (unless
 * --allow-existing, which only adds what is missing to Rock Foundation
 * Automobile and never changes what is there); the schema is not applied.
 *
 *   --new-owner-link   only a fresh set-password link for the Owner (the
 *                      previous link stops working). Nothing else changes.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { PrismaClient, type ModuleStatus, type Prisma } from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';
import { DEFAULT_OPTIONAL_ROLES } from '@ejo/utils/edition';
import { CORE_ROLES, OPTIONAL_ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS } from '../lib/authz/catalogue';
import { platformModules } from '../lib/modules';
import { SYSTEM_DEPARTMENTS } from '../lib/structure-rules';
import { branchCode as derivedBranchCode } from '../lib/employee-id';
import { nextEmployeeIdIn } from '../lib/staff-ids';
import {
  SETUP_BRANDING, SETUP_ORG_NAME, SETUP_ORG_SLUG, SET_PASSWORD_LINK_HOURS,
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

type Outcome = {
  organisation: { id: string; created: boolean; optionalRoles: string[] };
  branch: { name: string; created: boolean };
  departments: number;
  rolesCreated: number;
  owner: { id: string; created: boolean; employeeId: string | null; name: string };
  link: { url: string; expiresAt: Date } | null;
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
    for (const slug of [...CORE_ROLES, ...OPTIONAL_ROLES]) {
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
    // The sign-in row, as the Staff page makes it: a password nobody knows until the Owner sets their own from the link.
    const account = await tx.account.findFirst({ where: { userId: owner.id, providerId: 'credential' }, select: { id: true } });
    if (!account) await tx.account.create({ data: { userId: owner.id, accountId: owner.id, providerId: 'credential', password: unusableHash } });

    // The link, unless the Owner has already signed in (then "Forgot password" or --new-owner-link).
    const signedInBefore = Boolean(owner.lastLoginAt) || (await tx.session.count({ where: { userId: owner.id } })) > 0;
    const link = ownerCreated || !account || !signedInBefore ? await issueLink(tx, owner.id, plan.portalUrl) : null;
    if (!link) notes.push('The Owner has signed in before, so no set-password link was made. Use "Forgot password" on the sign-in page, or run again with --new-owner-link.');

    await tx.auditLog.create({
      data: {
        organisationId: org.id,
        userId: null,
        action: 'organisation.set_up',
        entityType: 'Organisation',
        entityId: org.id,
        metadata: { by: 'npm run setup:production', organisationCreated: orgCreated, branch: branch.name, branchCreated, owner: plan.ownerEmail, ownerCreated, employeeId: owner.employeeId, optionalRoles: org.optionalRoles, setPasswordLink: link ? 'issued' : 'not issued' },
      },
    });

    return {
      organisation: { id: org.id, created: orgCreated, optionalRoles: org.optionalRoles },
      branch: { name: branch.name, created: branchCreated },
      departments: departments.count,
      rolesCreated,
      owner: { id: owner.id, created: ownerCreated, employeeId: owner.employeeId, name: owner.fullName },
      link,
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
  printLink(result.link);
}

function printLink(link: { url: string; expiresAt: Date }): void {
  say();
  say('  Set-your-password link (works once, until ' + lagosDateTime(link.expiresAt) + ' Lagos time):');
  say();
  say(`  ${link.url}`);
  say();
  say('  Give it only to the Owner, in person or by a private message. It is a key to the');
  say('  account until it is used. If it expires, run this again with --new-owner-link, or');
  say('  use "Forgot password" on the sign-in page once email is set up.');
}

async function main(): Promise<void> {
  const flags = setupFlags(process.argv.slice(2));
  if (flags.unknown.length) refuse(`unknown option${flags.unknown.length === 1 ? '' : 's'}: ${flags.unknown.join(' ')}. Use --env-file <file>, --allow-existing or --new-owner-link.`, 2);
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
      const code = (err as { code?: string })?.code;
      if (code === 'P2021' || code === 'P2022') refuse('the database has no tables yet (or an older schema). Apply the schema first: docs/SETUP.md, "Apply the schema".');
      if (code === 'P1000' || code === 'P1001' || code === 'P1003') refuse(`the database could not be reached (${code}). Check DIRECT_URL / DATABASE_URL.`);
      throw err;
    }
    const refusal = existingDataRefusal({ organisations }, flags);
    if (refusal) refuse(refusal);

    if (flags.newOwnerLink) {
      await newOwnerLink(prisma, p);
      return;
    }

    // Computed before the transaction (hashing is slow on purpose). Random, never shown, never stored anywhere else.
    const unusableHash = await hashPassword(randomBytes(32).toString('hex'));
    const r = await setUp(prisma, p, unusableHash);

    say();
    say(`${SETUP_ORG_NAME} is ${r.organisation.created ? 'set up' : 'complete (only what was missing was added)'}.`);
    say(`  Organisation       ${SETUP_ORG_NAME} (${SETUP_ORG_SLUG})${r.organisation.created ? '' : ', already there'}`);
    say(`  Optional roles on  ${r.organisation.optionalRoles.join(', ') || 'none'} (Owner/GMD, Administrator and Front Desk are always on)`);
    say(`  Branch             ${r.branch.name}${r.branch.created ? '' : ', already there'} (${r.departments} department${r.departments === 1 ? '' : 's'} added)`);
    say(`  Roles added        ${r.rolesCreated}`);
    say(`  Owner              ${r.owner.name} <${p.ownerEmail}>, employee ID ${r.owner.employeeId ?? 'none'}${r.owner.created ? '' : ', already there'}`);
    say('  No customers, vehicles, job cards, other staff or sample records were created.');
    for (const n of r.notes) say(`  Note: ${n}`);
    if (r.link) printLink(r.link);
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
