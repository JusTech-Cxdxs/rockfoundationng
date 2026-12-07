'use server';

import { lockRows } from '@/lib/integrity';
import { isUniqueClashOn, retryOnNumberClash } from '@/lib/integrity-core';
import { after } from 'next/server';
import { nextEmployeeId, sendStaffAccessEmail } from '@/lib/staff-onboarding';
import { revalidatePath } from 'next/cache';
import { prisma, Prisma } from '@ejo/database';
import { getWorkshopBranchId, writeAuditLog } from '@/lib/workshop-core';
import { EDITION } from '@ejo/utils/edition';
import { backfillEmployeeIds, missingEmployeeIdWhere } from '@/lib/staff-ids';
import { listedStaffWhere, staffStatusWhere } from '@/lib/staff-scope';
import { ADMIN_ROLE_SLUGS, isGmd, activeChangeRefusal, showsDeleteButton, cleanCompanyEmail, deleteRefusal, lastHolderRefusal, STAFF_GONE, confirmEmailMatches, ERASED_PROFILE_FIELDS, ERASED_SUMMARY, ERASED_USER_FIELDS, erasedEmail, isErasedEmail, PERMANENT_DELETE_DENIED, permanentDeleteRefusal, deleteConfirmValue, permanentDeleteConfirmValue, hasLogin, noLoginEmail, type StaffActor, type StaffTarget } from '@/lib/staff-rules';
import { cleanEmployeeId } from '@/lib/employee-id';
import { moveStaffToBinKept, RETENTION_DAYS } from '@/lib/recycle-bin/server';
import { binLabel, binState, cleanReason, isKeptAccount } from '@/lib/recycle-bin/rules';
import { authorize, getPrincipal, inMyOrganisation, refuse } from '@/lib/authz/server';
import { ANALYTICS_ACCESS_ROLE, ROLE_DESCRIPTIONS, ROLE_LABELS, scopeFor } from '@/lib/authz/catalogue';
import { roleShown } from '@/lib/edition';
import { hashPassword } from 'better-auth/crypto';
import { randomBytes } from 'node:crypto';
import { sendEmail } from '@/lib/email';
import { portalBaseUrl } from '@/lib/portal-url';
import { logFailure } from '@/lib/log';
import { renderWorkflowNoticeEmail } from '@/lib/email-templates/workflow-notice';
import { portalConfig } from '@/lib/site-config';

export type AdminUserRow = { id: string; fullName: string; email: string; companyEmail: string | null; employeeId: string | null; isActive: boolean; branch: string | null; department: string | null; roles: { id: string; name: string; isPlatform: boolean }[] };
export type AssignableRole = { id: string; name: string; isPlatform: boolean; slug: string; /** This person may give it (only an Owner gives the Owner, Chairman or Administrator role). */ assignable?: boolean };

async function actorOrg() {
  const p = await getPrincipal();
  const me = await prisma.user.findUnique({ where: { id: p.userId }, select: { organisationId: true } });
  // Headquarters administrators manage the whole organisation; a Branch
  // Administrator only their own branch. Decided by the scope held, whatever
  // role gave it: a custom role granted user management on the Roles page
  // manages only its own branch.
  const branchOnly = !p.isSuperAdmin && scopeFor(p, 'admin.users.manage') === 'BRANCH' ? (p.branchId ?? '__no_branch__') : null;
  return { p, organisationId: me?.organisationId ?? null, branchOnly };
}

// ADMIN_ROLE_SLUGS (lib/staff-rules.ts): the roles only the Owner (or the
// platform team) may hand out — nobody makes themselves or a colleague an
// Owner, the Chairman (who sees costs and profit) or an Administrator.

/** The platform owner (PLATFORM_OWNER_EMAIL), whom only they can change. */
function isPlatformOwnerEmail(email: string): boolean {
  const owner = process.env.PLATFORM_OWNER_EMAIL?.trim().toLowerCase();
  return Boolean(owner) && email.toLowerCase() === owner;
}

function staffActor(p: { userId: string; isSuperAdmin: boolean; roleSlugs: string[] }, branchOnly: string | null): StaffActor {
  return { userId: p.userId, isSuperAdmin: p.isSuperAdmin, roleSlugs: p.roleSlugs, branchOnly: Boolean(branchOnly) };
}

function staffTarget(u: { id: string; email: string; isActive: boolean; deletedAt: Date | null; roles: { role: { slug: string; isSuperAdmin: boolean } }[] }): StaffTarget {
  return { id: u.id, roleSlugs: u.roles.map((r) => r.role.slug), isPlatform: u.roles.some((r) => r.role.isSuperAdmin), isPlatformOwner: isPlatformOwnerEmail(u.email), isActive: u.isActive, deleted: Boolean(u.deletedAt) };
}

/** Users of the person's organisation (search by name, email or employee ID). */
export type UserFilters = { status?: string; branchId?: string; roleId?: string; /** Every matching person (an export), not the first 300. */ all?: boolean };
export type UserCounts = { total: number; active: number; off: number; withoutId: number };

export async function listUsersForAdmin(q?: string, filters: UserFilters = {}): Promise<{ users: AdminUserRow[]; roles: AssignableRole[]; isPlatformTeam: boolean; canDelete: boolean; me: string; counts: UserCounts }> {
  await authorize('admin.users.manage', undefined, 'users.list');
  const { p, organisationId, branchOnly } = await actorOrg();
  const term = q?.trim().slice(0, 80);
  // Everyone this administrator manages (the platform team is invisible to organisations).
  // People in the Recycle bin are not listed (they are restored from the bin).
  const scope = { ...listedStaffWhere(organisationId, p.isSuperAdmin), ...(branchOnly ? { branchId: branchOnly } : {}) };
  // "noid": the people counted under "Without employee ID" (the same rule), so the count opens exactly them.
  // "never": active accounts never signed in (the IT figure, lib/staff-scope).
  const status = filters.status === 'noid' ? { AND: [missingEmployeeIdWhere()] } : staffStatusWhere(filters.status) ?? {};
  // A branch asked for, or the branch lens (headquarters looking at one branch).
  const wanted = filters.branchId || p.lensBranchId || '';
  const branch = wanted && !branchOnly ? { branchId: wanted.slice(0, 40) } : {};
  const role = filters.roleId ? { roles: { some: { roleId: filters.roleId.slice(0, 40) } } } : {};
  const [users, roles, byActive, withoutId] = await Promise.all([
    prisma.user.findMany({
      // The platform team is invisible to organisations.
      where: { ...scope, ...status, ...branch, ...role, ...(term ? { OR: [{ fullName: { contains: term, mode: 'insensitive' } }, { email: { contains: term, mode: 'insensitive' } }, { companyEmail: { contains: term, mode: 'insensitive' } }, { employeeId: { contains: term, mode: 'insensitive' } }] } : {}) },
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
      take: filters.all ? 20_000 : 300,
      select: { id: true, fullName: true, email: true, companyEmail: true, employeeId: true, isActive: true, branch: { select: { name: true } }, department: { select: { name: true } }, roles: { select: { role: { select: { id: true, name: true, isSuperAdmin: true } } } } },
    }),
    prisma.role.findMany({ where: { ...(organisationId ? { organisationId } : {}), ...(branchOnly ? { slug: { notIn: ADMIN_ROLE_SLUGS } } : {}) }, orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true, isSuperAdmin: true } }),
    prisma.user.groupBy({ by: ['isActive'], where: scope, _count: { _all: true } }),
    prisma.user.count({ where: { AND: [scope, missingEmployeeIdWhere()] } }),
  ]);
  const active = byActive.find((r: { isActive: boolean }) => r.isActive)?._count._all ?? 0;
  const off = byActive.find((r: { isActive: boolean }) => !r.isActive)?._count._all ?? 0;
  return {
    me: p.userId,
    isPlatformTeam: p.isSuperAdmin,
    // Delete (to the Recycle bin): the Owner / GMD and the Administrator.
    canDelete: showsDeleteButton(p),
    counts: { total: active + off, active, off, withoutId },
    users: users.map((u: (typeof users)[number]) => ({ id: u.id, fullName: u.fullName, email: u.email, companyEmail: u.companyEmail, employeeId: u.employeeId, isActive: u.isActive, branch: u.branch?.name ?? null, department: u.department?.name ?? null, roles: u.roles.map((r: { role: { id: string; name: string; isSuperAdmin: boolean } }) => ({ id: r.role.id, name: r.role.name, isPlatform: r.role.isSuperAdmin })) })),
    // Organisation administrators never see the platform role as an option, and only an Owner sees the
    // Owner, Chairman and Administrator roles in "Give a role" (the server refuses them to anyone else).
    // …and, with a module switched off, never a role that only does that work (holders keep theirs).
    roles: roles.filter((r: { isSuperAdmin: boolean; slug: string }) => (p.isSuperAdmin || !r.isSuperAdmin) && roleShown(r.slug)).map((r: { id: string; name: string; slug: string; isSuperAdmin: boolean }) => ({ id: r.id, name: r.name, slug: r.slug, isPlatform: r.isSuperAdmin, assignable: mayGiveRole(p, r.slug) })),
  };
}

/** Only an Owner (or the platform team) gives the Owner, Chairman or Administrator role; the server checks it in checkPair and createStaff. */
function mayGiveRole(p: { isSuperAdmin: boolean; roleSlugs: string[] }, slug: string): boolean {
  return p.isSuperAdmin || p.roleSlugs.includes('owner') || !ADMIN_ROLE_SLUGS.includes(slug);
}

async function checkPair(userId: string, roleId: string) {
  const { p, organisationId, branchOnly } = await actorOrg();
  const [user, role] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true, email: true, isActive: true, organisationId: true, branchId: true, deletedAt: true, roles: { select: { role: { select: { isSuperAdmin: true } } } } } }),
    prisma.role.findUnique({ where: { id: roleId }, select: { id: true, name: true, slug: true, isSuperAdmin: true, organisationId: true } }),
  ]);
  if (!user || !role || user.deletedAt) throw new Error('That person or role no longer exists — refresh the page.');
  if (!p.isSuperAdmin && (user.organisationId !== organisationId || role.organisationId !== organisationId)) throw new Error('You can only manage people and roles in your own organisation.');
  if (role.isSuperAdmin && !p.isSuperAdmin) throw new Error('Only the platform team can grant or remove the Platform Administrator role.');
  if (branchOnly && user.branchId !== branchOnly) throw new Error('You can only manage the people of your own branch.');
  if (branchOnly && ADMIN_ROLE_SLUGS.includes(role.slug)) throw new Error(`Only the Owner can give the ${role.name} role.`);
  if (userId === p.userId) throw new Error('You cannot change your own roles. Ask the Owner.');
  // Only an Owner gives or takes the Owner, Chairman or Administrator role.
  if (ADMIN_ROLE_SLUGS.includes(role.slug) && !p.isSuperAdmin && !p.roleSlugs.includes('owner')) throw new Error(`Only the Owner can give or remove the ${role.name} role.`);
  const targetIsPlatform = user.roles.some((r: { role: { isSuperAdmin: boolean } }) => r.role.isSuperAdmin);
  if (targetIsPlatform && !p.isSuperAdmin) throw new Error('That person no longer exists — refresh the page.');
  // The platform OWNER (PLATFORM_OWNER_EMAIL) can only be changed by the owner — not even by other platform-team members.
  const owner = process.env.PLATFORM_OWNER_EMAIL?.trim().toLowerCase();
  if (owner && user.email.toLowerCase() === owner) {
    const actor = await prisma.user.findUnique({ where: { id: p.userId }, select: { email: true } });
    if (actor?.email.toLowerCase() !== owner) throw new Error("The platform owner's account can only be changed by the owner.");
  }
  return { p, user, role };
}

/** Whether a change of access is emailed to this person: only someone who can sign in, while switched on (sendStaffAccessEmail). */
const accessEmailGoes = (u: { email: string; isActive: boolean }) => u.isActive && hasLogin(u.email);

/** Give a person a role. The Platform Administrator role needs the platform team AND the database marker (v22).
 * `emailed`: their updated access is on its way to them (never to a staff record without a login). */
export async function assignRole(userId: string, roleId: string): Promise<{ emailed: boolean }> {
  await authorize('admin.users.manage', undefined, 'users.assignRole');
  const { p, user, role } = await checkPair(userId, roleId);
  const exists = await prisma.userRole.findUnique({ where: { userId_roleId: { userId, roleId } }, select: { id: true } });
  if (exists) return { emailed: false };
  try {
    if (role.isSuperAdmin) {
      // Verified platform team → set the database's platform-owner marker for this one transaction.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ejo.platform_owner_grant = 'on'`;
        await tx.userRole.create({ data: { userId, roleId } });
      });
    } else {
      await prisma.userRole.create({ data: { userId, roleId } });
    }
  } catch (err) {
    // Two administrators gave the same role at the same moment: it is given — done.
    if (isUniqueClashOn(err, 'userId') || isUniqueClashOn(err, 'roleId')) return { emailed: false };
    throw err;
  }
  await writeAuditLog({ userId: p.userId, action: 'user.role_assigned', entityType: 'User', entityId: userId, metadata: { person: user.fullName, role: role.name } });
  // The person is told, with their full, current access (after the response) — when they can sign in.
  const emailed = accessEmailGoes(user);
  if (emailed) after(() => sendStaffAccessEmail(userId, 'updated', `You were given the role ${role.name}.`).then(() => undefined));
  revalidatePath('/users');
  return { emailed };
}

/**
 * The Owner / GMD gives Workshop Analytics to one person (or takes it back):
 * the "Analytics access" role, made for the organisation the first time it
 * is given. Nobody else may, the Administrator included.
 */
export async function setAnalyticsAccess(userId: string, on: boolean): Promise<void> {
  await authorize('admin.users.manage', undefined, 'users.setAnalyticsAccess');
  const { p, organisationId } = await actorOrg();
  if (!p.roleSlugs.includes('owner')) return refuse('admin.roles.manage', 'users.setAnalyticsAccess', 'Only the Owner / GMD can give analytics to someone.');
  if (!organisationId) throw new Error('Your account is not in an organisation.');
  const role = await prisma.role.upsert({
    where: { organisationId_slug: { organisationId, slug: ANALYTICS_ACCESS_ROLE } },
    update: {},
    create: { organisationId, slug: ANALYTICS_ACCESS_ROLE, name: ROLE_LABELS[ANALYTICS_ACCESS_ROLE] ?? 'Analytics access', description: ROLE_DESCRIPTIONS[ANALYTICS_ACCESS_ROLE] ?? null, isSystem: true },
    select: { id: true },
  });
  if (on) await assignRole(userId, role.id);
  else await removeRole(userId, role.id);
}

/** Remove a role from a person. The last platform-team member can never be removed. */
export async function removeRole(userId: string, roleId: string): Promise<{ emailed: boolean }> {
  await authorize('admin.users.manage', undefined, 'users.removeRole');
  const { p, user, role } = await checkPair(userId, roleId);
  // Counted and removed with the role locked: two administrators removing
  // each other at the same moment can never leave the platform with no
  // Platform Administrator, or a business with no Owner.
  const removed = await prisma.$transaction(async (tx) => {
    await lockRows(tx, 'role', [roleId]);
    if (role.isSuperAdmin && (await tx.userRole.count({ where: { roleId } })) <= 1) throw new Error('This is the last Platform Administrator. The platform must always have one.');
    // Only when it would leave no ACTIVE Owner: taking the role from a
    // deactivated former Owner is always fine.
    if (role.slug === 'owner') {
      const target = await tx.user.findUnique({ where: { id: userId }, select: { isActive: true } });
      const othersActive = await tx.userRole.count({ where: { roleId, userId: { not: userId }, user: { isActive: true } } });
      if (target?.isActive && othersActive === 0) {
        throw new Error('This is the business\'s last active Owner. Give the role to someone else first.');
      }
    }
    return (await tx.userRole.deleteMany({ where: { userId, roleId } })).count;
  });
  if (removed === 0) return { emailed: false };
  await writeAuditLog({ userId: p.userId, action: 'user.role_removed', entityType: 'User', entityId: userId, metadata: { person: user.fullName, role: role.name } });
  const emailed = accessEmailGoes(user);
  if (emailed) after(() => sendStaffAccessEmail(userId, 'updated', `The role ${role.name} was removed from your account.`).then(() => undefined));
  revalidatePath('/users');
  return { emailed };
}

// ── Adding people and switching them off ────────────────────────────────

export type StaffPlacement = { branches: { id: string; name: string }[]; departments: { id: string; name: string; branchId: string }[]; branchLocked: string | null; /** One workshop (EDITION.multiBranch off): no branch is chosen; everyone is placed in the workshop's one branch. */ oneWorkshop?: boolean };

/** One workshop (EDITION.multiBranch off): the branch every new record goes to —
 * the organisation's Workshop branch, else its oldest branch. Null when it has none. */
async function theOneBranchId(organisationId: string | null): Promise<string | null> {
  const workshop = await getWorkshopBranchId().catch(() => null);
  if (workshop) return workshop;
  const first = await prisma.branch.findFirst({ where: organisationId ? { businessUnit: { organisationId } } : {}, orderBy: { createdAt: 'asc' }, select: { id: true } });
  return first?.id ?? null;
}

/** Where a new person can be placed by this administrator: their
 * organisation's branches (a Owner: only their own). */
/** The roles an administrator may give a new person (no platform roles; a Owner: no administrator roles). */
export async function rolesForNewStaff(): Promise<AssignableRole[]> {
  await authorize('admin.users.manage', undefined, 'users.roles_for_new');
  const { p, organisationId, branchOnly } = await actorOrg();
  const roles = await prisma.role.findMany({ where: { organisationId: organisationId ?? '__none__', isSuperAdmin: false, ...(branchOnly ? { slug: { notIn: ADMIN_ROLE_SLUGS } } : {}) }, orderBy: { name: 'asc' }, select: { id: true, name: true, slug: true } });
  // With a module switched off, the roles that only do its work are not offered; nor a role this person may not give.
  return roles.filter((r: { slug: string }) => roleShown(r.slug) && mayGiveRole(p, r.slug)).map((r: { id: string; name: string; slug: string }) => ({ id: r.id, name: r.name, slug: r.slug, isPlatform: false }));
}

export async function staffPlacementOptions(): Promise<StaffPlacement> {
  await authorize('admin.users.manage', undefined, 'users.placement');
  const { p, organisationId, branchOnly } = await actorOrg();
  const inOrg = p.isSuperAdmin && !organisationId ? {} : { businessUnit: { organisationId: organisationId ?? '__none__' } };
  // One workshop: the one branch, chosen for them (no branch field on the form).
  const one = !EDITION.multiBranch && !branchOnly ? await theOneBranchId(organisationId) : null;
  const branches = await prisma.branch.findMany({ where: { ...inOrg, ...(branchOnly ? { id: branchOnly } : one ? { id: one } : {}) }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  const departments = await prisma.department.findMany({ where: { branchId: { in: branches.map((b: { id: string }) => b.id) }, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, branchId: true } });
  return { branches, departments, branchLocked: branchOnly, ...(EDITION.multiBranch ? {} : { oneWorkshop: true }) };
}

export type NewStaffInput = { fullName: string; /** Only with a login. */ email?: string; /** "Give this person a login": a welcome email with a set-password link. Without it, a staff record only. */ giveLogin?: boolean; phone?: string; /** Required with several branches; with one workshop (EDITION.multiBranch off) left out and filled with the one branch. */ branchId?: string; departmentId?: string; roleId?: string; /** Optional work mailbox, separate from the sign-in email. */ companyEmail?: string };

/**
 * An administrator adds a staff member. The employee ID is issued by the
 * server (ORG-BRANCH-NNNN, lib/employee-id.ts). The account is created with an
 * unusable random password and the person is emailed a welcome — their
 * employee ID, roles, branch, exactly what they may do, the rules, and a
 * one-time link to set their own password (no password is ever sent by email
 * or seen by the administrator).
 * Headquarters places people in any branch of the organisation; a Branch
 * Administrator only in their own branch and never with an administrator role.
 */
export async function createStaffMember(input: NewStaffInput): Promise<{ id: string; employeeId: string; emailSent: boolean; login: boolean }> {
  await authorize('admin.users.manage', undefined, 'users.create');
  const { p, organisationId, branchOnly } = await actorOrg();
  const fullName = input.fullName.trim().replace(/\s+/g, ' ');
  const giveLogin = input.giveLogin !== false;
  // Without a login: a placeholder address on the reserved .invalid domain (lib/staff-rules.ts), never shown, never emailed.
  const email = giveLogin ? (input.email ?? '').trim().toLowerCase() : noLoginEmail(randomBytes(9).toString('hex'));
  if (fullName.length < 2) throw new Error('Enter the person\'s full name.');
  if (giveLogin && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !hasLogin(email))) throw new Error('Enter a valid work email address for their login.');
  const company = cleanCompanyEmail(input.companyEmail);
  if (!company.ok) throw new Error(company.message);
  // One workshop: no branch is chosen on the form; the person goes to the one branch.
  const branchId = input.branchId || (!EDITION.multiBranch ? (branchOnly ?? await theOneBranchId(organisationId)) : null) || '';
  // The branch must be in this organisation (a Owner: their own).
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true, businessUnit: { select: { organisationId: true } } } });
  const branchOrg = branch?.businessUnit.organisationId ?? null;
  if (!branch || (!p.isSuperAdmin && branchOrg !== organisationId)) throw new Error(EDITION.multiBranch ? 'Choose a branch of your organisation.' : 'The workshop is not set up yet. Ask the Owner to finish setting up the workshop first.');
  if (branchOnly && branch.id !== branchOnly) throw new Error('You can only add people to your own branch.');
  if (input.departmentId) {
    const dept = await prisma.department.findFirst({ where: { id: input.departmentId, branchId: branch.id, isActive: true }, select: { id: true } });
    if (!dept) throw new Error(EDITION.multiBranch ? 'That department is not in the chosen branch.' : 'Choose one of the workshop\'s departments.');
  } else if (await prisma.department.count({ where: { branchId: branch.id, isActive: true } })) {
    // Each staff record is in one department.
    throw new Error('Choose their department.');
  }
  let role: { id: string; name: string; slug: string } | null = null;
  if (input.roleId) {
    const r = await prisma.role.findUnique({ where: { id: input.roleId }, select: { id: true, name: true, slug: true, isSuperAdmin: true, organisationId: true } });
    if (!r || r.isSuperAdmin || r.organisationId !== branchOrg) throw new Error('Choose a role of this organisation.');
    if (branchOnly && ADMIN_ROLE_SLUGS.includes(r.slug)) throw new Error('Only the Owner can give the Owner role.');
    // The same rule as giving a role later (checkPair): only an Owner gives the Owner, Chairman or Administrator role.
    if (ADMIN_ROLE_SLUGS.includes(r.slug) && !p.isSuperAdmin && !p.roleSlugs.includes('owner')) throw new Error(`Only the Owner can give the ${r.name} role.`);
    role = r;
  }
  const clash = await prisma.user.findUnique({ where: { email }, select: { deletedAt: true } });
  if (clash) throw new Error(clash.deletedAt ? 'That email address belongs to a staff account in the Recycle bin. Restore it from the Recycle bin instead.' : 'Someone already has that email address.');
  const phone = input.phone?.trim().slice(0, 40) || null;
  // Unusable until the person sets their own password from the email link.
  const unusable = await hashPassword(randomBytes(32).toString('hex'));

  // Two administrators adding people to the same branch at the same moment:
  // the unique employee ID refuses the second, which simply takes the next number.
  const created = await retryOnNumberClash('employeeId', async () => {
    const employeeId = await nextEmployeeId(branch.id);
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { fullName, email, companyEmail: company.value, employeeId, phone, organisationId: branchOrg, branchId: branch.id, departmentId: input.departmentId || null, isActive: true, accountType: 'EMPLOYEE' },
        select: { id: true, employeeId: true },
      });
      // A login: a credential with an unusable password until they set their own. Without one, nothing to sign in with.
      if (giveLogin) await tx.account.create({ data: { userId: user.id, accountId: user.id, providerId: 'credential', password: unusable } });
      if (role) await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });
      return user;
    });
  }).catch((err) => {
    if (isUniqueClashOn(err, 'email')) throw new Error('Someone already has that email address.');
    throw err;
  });
  await writeAuditLog({ userId: p.userId, action: 'user.created', entityType: 'User', entityId: created.id, metadata: { person: fullName, ...(giveLogin ? { email } : { login: false }), employeeId: created.employeeId, branchId: branch.id, role: role?.name } });
  if (role) await writeAuditLog({ userId: p.userId, action: 'user.role_assigned', entityType: 'User', entityId: created.id, metadata: { person: fullName, role: role.name } });

  // "Sent" means the mail server accepted it; the page says so and points to
  // "Forgot password" (or "Send the welcome email again") if it does not arrive.
  const emailSent = giveLogin ? await sendStaffAccessEmail(created.id, 'welcome') : false;
  revalidatePath('/users');
  return { id: created.id, employeeId: created.employeeId ?? '', emailSent, login: giveLogin };
}

/**
 * "Give this person a login": a staff member without one gets their work
 * email as their sign-in address, a credential with an unusable password, and
 * the welcome email with a link to set their own password. Their staff record,
 * roles and history are unchanged.
 */
export async function giveStaffLogin(userId: string, emailRaw: string): Promise<{ emailSent: boolean }> {
  await authorize('admin.users.manage', undefined, 'users.give_login');
  const { p, user } = await manageableStaff(userId);
  if (hasLogin(user.email)) throw new Error('This person already has a login.');
  if (isErasedEmail(user.email)) throw new Error(STAFF_GONE);
  if (!user.isActive) throw new Error('Switch the account back on first.');
  const email = String(emailRaw ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !hasLogin(email)) throw new Error('Enter a valid work email address for their login.');
  const clash = await prisma.user.findUnique({ where: { email }, select: { id: true, deletedAt: true } });
  if (clash) throw new Error(clash.deletedAt ? 'That email address belongs to a staff account in the Recycle bin.' : 'Someone already has that email address.');
  const unusable = await hashPassword(randomBytes(32).toString('hex'));
  await prisma.$transaction(async (tx) => {
    // Compare-and-set: only while they still have no login.
    const done = await tx.user.updateMany({ where: { id: user.id, email: user.email }, data: { email } });
    if (done.count !== 1) throw new Error('This person was just changed by someone else — refresh the page.');
    if (!(await tx.account.findFirst({ where: { userId: user.id, providerId: 'credential' }, select: { id: true } }))) {
      await tx.account.create({ data: { userId: user.id, accountId: user.id, providerId: 'credential', password: unusable } });
    }
  }).catch((err) => {
    if (isUniqueClashOn(err, 'email')) throw new Error('Someone already has that email address.');
    throw err;
  });
  await writeAuditLog({ userId: p.userId, action: 'user.login_given', entityType: 'User', entityId: user.id, metadata: { person: user.fullName, email, employeeId: user.employeeId } });
  const emailSent = await sendStaffAccessEmail(user.id, 'welcome');
  revalidatePath('/users');
  revalidatePath(`/users/${user.id}`);
  return { emailSent };
}

/** Target of a staff action: in this administrator's organisation (and branch, for a Owner). */
async function manageableStaff(userId: string) {
  const { p, organisationId, branchOnly } = await actorOrg();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true, email: true, companyEmail: true, isActive: true, deletedAt: true, employeeId: true, organisationId: true, branchId: true, roles: { select: { role: { select: { slug: true, isSuperAdmin: true } } } } } });
  const targetIsPlatform = Boolean(user?.roles.some((r: { role: { isSuperAdmin: boolean } }) => r.role.isSuperAdmin));
  // In the Recycle bin: as good as gone until it is restored.
  if (!user || user.deletedAt || (!p.isSuperAdmin && (targetIsPlatform || user.organisationId !== organisationId))) throw new Error(STAFF_GONE);
  if (branchOnly && user.branchId !== branchOnly) throw new Error('You can only manage the people of your own branch.');
  return { p, user, branchOnly };
}

/** Send the welcome email again (a fresh set-password link; earlier links still expire on their own). */
export async function resendWelcomeEmail(userId: string): Promise<boolean> {
  await authorize('admin.users.manage', undefined, 'users.resendWelcome');
  const { p, user } = await manageableStaff(userId);
  if (!user.isActive) throw new Error('Switch the account back on first.');
  if (!hasLogin(user.email)) throw new Error('This person has no login. Give them one first.');
  const sent = await sendStaffAccessEmail(user.id, 'welcome');
  await writeAuditLog({ userId: p.userId, action: 'user.welcome_resent', entityType: 'User', entityId: user.id, metadata: { person: user.fullName, sent } });
  return sent;
}

/** Give an employee ID to everyone in reach who has none yet (lib/staff-ids.ts: by branch, or the organisation's own number for people with no branch). */
export async function assignMissingEmployeeIds(): Promise<number> {
  await authorize('admin.users.manage', undefined, 'users.assignEmployeeIds');
  const { p, organisationId, branchOnly } = await actorOrg();
  let given = 0;
  try {
    // Only where still empty (compare-and-set): a second administrator doing the same never double-issues.
    given = (await backfillEmployeeIds(prisma, { organisationId, branchId: branchOnly })).given;
  } finally {
    // Recorded even if it stops part-way (each ID itself is also in the journal).
    if (given) await writeAuditLog({ userId: p.userId, action: 'user.employee_ids_assigned', entityType: 'User', entityId: 'bulk', metadata: { count: given } });
    revalidatePath('/users');
  }
  return given;
}

/**
 * The Staff page runs this as it opens: anyone in reach still without an
 * employee ID gets one, so nobody is ever left without (accounts made by the
 * seed, an older import, or before IDs existed). Idempotent and cheap when
 * there is nothing to do (one count). No revalidatePath: it runs while the
 * page renders, before the list is read.
 */
export async function ensureEmployeeIds(): Promise<number> {
  await authorize('admin.users.manage', undefined, 'users.ensureEmployeeIds');
  const { p, organisationId, branchOnly } = await actorOrg();
  if (!organisationId) return 0;
  const scope = { organisationId, branchId: branchOnly };
  if ((await prisma.user.count({ where: missingEmployeeIdWhere(scope) })) === 0) return 0;
  const { given } = await backfillEmployeeIds(prisma, { ...scope, limit: 200 });
  if (given) await writeAuditLog({ userId: p.userId, action: 'user.employee_ids_assigned', entityType: 'User', entityId: 'bulk', metadata: { count: given, automatic: true } });
  return given;
}

/**
 * Switch a person off (or back on). Off: they are signed out everywhere at
 * once and cannot sign in; nothing they did is touched. Never yourself, never
 * the platform owner, and never the business's last active Owner.
 */
export async function setStaffActive(userId: string, active: boolean, reason: string): Promise<{ emailed: boolean }> {
  await authorize('admin.users.manage', undefined, active ? 'users.reactivate' : 'users.deactivate');
  const { p, organisationId, branchOnly } = await actorOrg();
  const why = reason.trim().slice(0, 200);
  if (!active && why.length < 3) throw new Error('Give the reason for switching this account off.');
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true, email: true, isActive: true, deletedAt: true, organisationId: true, branchId: true, roles: { select: { role: { select: { id: true, slug: true, isSuperAdmin: true } } } } } });
  if (!user) throw new Error(STAFF_GONE);
  if (!p.isSuperAdmin && user.organisationId !== organisationId) throw new Error(STAFF_GONE);
  if (branchOnly && user.branchId !== branchOnly) throw new Error('You can only manage the people of your own branch.');
  // Who may switch whom (lib/staff-rules.ts): never yourself, never the
  // platform owner, an Owner only by an Owner, nobody in the Recycle bin.
  const refused = activeChangeRefusal(staffActor(p, branchOnly), staffTarget(user), active);
  if (refused) throw new Error(refused);
  if (user.isActive === active) return { emailed: false };

  await prisma.$transaction(async (tx) => {
    // Never leave the business without an active Owner, nor the platform
    // without a Platform Administrator: EVERY such role the person holds is
    // checked, counted under the role locks.
    const guarded = user.roles.filter((r: { role: { slug: string; isSuperAdmin: boolean } }) => r.role.slug === 'owner' || r.role.isSuperAdmin).map((r: { role: { id: string; slug: string; isSuperAdmin: boolean } }) => r.role);
    if (!active && guarded.length) {
      await lockRows(tx, 'role', guarded.map((r: { id: string }) => r.id));
      for (const role of guarded) {
        const othersActive = await tx.userRole.count({ where: { roleId: role.id, userId: { not: userId }, user: { isActive: true } } });
        const last = lastHolderRefusal(role, othersActive);
        if (last) throw new Error(last);
      }
    }
    // Compare and set: switched on or off by someone else a moment ago, or sent to the Recycle bin, changes nothing.
    const { count } = await tx.user.updateMany({ where: { id: userId, isActive: !active, deletedAt: null }, data: { isActive: active } });
    if (count !== 1) throw new Error('This account was changed by someone else a moment ago — refresh the page.');
    // Signed out everywhere, immediately.
    if (!active) await tx.session.deleteMany({ where: { userId } });
  });
  await writeAuditLog({ userId: p.userId, action: active ? 'user.reactivated' : 'user.deactivated', entityType: 'User', entityId: userId, metadata: { person: user.fullName, reason: why || undefined } });
  revalidatePath('/users');
  revalidatePath(`/users/${userId}`);
  // Switched back on: the person is told they can sign in again — when they
  // have a login. (Switched off: nothing is emailed; they are signed out and
  // their administrator speaks to them.)
  const emailed = active && hasLogin(user.email);
  if (emailed) after(() => tellReactivated(user.id));
  return { emailed };
}

/**
 * Signs a member of staff out on every phone and computer at once (a lost
 * phone, a shared computer, someone leaving in a hurry), without switching
 * the account off: they can sign in again with their password. The same
 * fences as switching an account off; recorded on the audit trail.
 */
export async function signOutEverywhere(userId: string): Promise<number> {
  await authorize('admin.users.manage', undefined, 'users.sign_out_everywhere');
  const { p, organisationId, branchOnly } = await actorOrg();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true, organisationId: true, branchId: true, roles: { select: { role: { select: { slug: true, isSuperAdmin: true } } } } } });
  if (!user) throw new Error('That person no longer exists — refresh the page.');
  const targetIsPlatform = user.roles.some((r: { role: { isSuperAdmin: boolean } }) => r.role.isSuperAdmin);
  if (!p.isSuperAdmin && (targetIsPlatform || user.organisationId !== organisationId)) throw new Error('That person no longer exists — refresh the page.');
  if (branchOnly && user.branchId !== branchOnly) throw new Error('You can only manage the people of your own branch.');
  if (!p.isSuperAdmin && !p.roleSlugs.includes('owner') && user.roles.some((r: { role: { slug: string } }) => r.role.slug === 'owner')) throw new Error('Only the Owner can sign out another Owner.');
  if (userId === p.userId) throw new Error('To sign yourself out, use Sign out in your account menu.');
  const { count } = await prisma.session.deleteMany({ where: { userId } });
  await writeAuditLog({ userId: p.userId, action: 'user.signed_out_everywhere', entityType: 'User', entityId: userId, metadata: { person: user.fullName, sessions: count } });
  revalidatePath('/users');
  return count;
}

export type StaffMemberDetail = {
  id: string; fullName: string; email: string; companyEmail: string | null; employeeId: string | null; phone: string | null; isActive: boolean;
  branch: string | null; department: string | null; departmentId: string | null; departments: { id: string; name: string }[]; roles: { name: string; isPlatform: boolean }[]; lastLoginAt: Date | null; createdAt: Date;
  /** Whether they can sign in; without a login the page offers "Give this person a login". */
  hasLogin: boolean;
  /** What is typed to confirm Delete: their email, or without a login their employee ID. */
  confirm: { value: string; what: string };
  isMe: boolean;
  /** The platform administrator sees Delete (to the Recycle bin); the Owner and the Administrator never do. */
  canDelete: boolean;
  /** Why Delete cannot go ahead yet (e.g. still switched on), when it is offered. */
  deleteBlocked: string | null;
  /** Whether this person may switch the account off (or on). */
  canSwitch: boolean;
  /** The Owner / GMD sees the Workshop analytics switch (not for themselves or another Owner). */
  canGiveAnalytics: boolean;
  /** They hold "Analytics access" now. */
  hasAnalytics: boolean;
};

/** One staff member, for their page on Staff (the same fences as every staff action). Null when out of reach or in the Recycle bin. */
export async function getStaffMember(userId: string): Promise<StaffMemberDetail | null> {
  await authorize('admin.users.manage', undefined, 'users.view');
  const found = await manageableStaff(String(userId ?? '').slice(0, 40)).catch(() => null);
  if (!found) return null;
  const { p, user } = found;
  // The tenant fence, checked again on the record itself.
  if (!(await inMyOrganisation(user.organisationId))) return null;
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { phone: true, lastLoginAt: true, createdAt: true, branchId: true, departmentId: true, branch: { select: { name: true } }, department: { select: { name: true } }, roles: { select: { role: { select: { name: true, slug: true, isSuperAdmin: true } } } } } });
  if (!u) return null;
  const departments = u.branchId ? await prisma.department.findMany({ where: { branchId: u.branchId, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }) : [];
  const target = staffTarget(user);
  return {
    id: user.id, fullName: user.fullName, email: user.email, companyEmail: user.companyEmail, employeeId: user.employeeId, phone: u.phone, isActive: user.isActive,
    branch: u.branch?.name ?? null, department: u.department?.name ?? null, departmentId: u.departmentId, departments, roles: u.roles.map((r) => ({ name: r.role.name, isPlatform: r.role.isSuperAdmin })),
    hasLogin: hasLogin(user.email), confirm: deleteConfirmValue(user),
    lastLoginAt: u.lastLoginAt, createdAt: u.createdAt, isMe: user.id === p.userId,
    // The Delete button: the Owner / GMD and the Administrator (lib/staff-rules.ts);
    // while the account is still on, the page says to switch it off first.
    canDelete: showsDeleteButton(p) && deleteRefusal(staffActor(p, null), { ...target, isActive: false }) === null,
    deleteBlocked: deleteRefusal(staffActor(p, null), target),
    canSwitch: activeChangeRefusal(staffActor(p, found.branchOnly), target, !user.isActive) === null,
    canGiveAnalytics: p.roleSlugs.includes('owner') && user.id !== p.userId && !u.roles.some((r) => r.role.slug === 'owner' || r.role.isSuperAdmin) && hasLogin(user.email) && user.isActive,
    hasAnalytics: u.roles.some((r) => r.role.slug === ANALYTICS_ACCESS_ROLE),
  };
}

/**
 * The Owner or an Administrator corrects a person's staff record: their
 * employee ID (unique, never emptied) and their optional company email.
 * Audited with the before and after values.
 */
export async function updateStaffRecord(userId: string, input: { employeeId: string; companyEmail: string; fullName?: string; phone?: string; departmentId?: string }): Promise<void> {
  await authorize('admin.users.manage', undefined, 'users.updateRecord');
  const { p, user } = await manageableStaff(userId);
  if (!(await inMyOrganisation(user.organisationId))) throw new Error(STAFF_GONE);
  // An Owner's record is the Owner's (or the platform team's) to change, like their account.
  if (!p.isSuperAdmin && !p.roleSlugs.includes('owner') && user.roles.some((r: { role: { slug: string } }) => r.role.slug === 'owner') && user.id !== p.userId) throw new Error('Only the Owner can change another Owner\'s record.');
  const id = cleanEmployeeId(input.employeeId);
  if (!id.ok) throw new Error(id.message);
  const company = cleanCompanyEmail(input.companyEmail);
  if (!company.ok) throw new Error(company.message);
  // Name, phone and department: part of every staff record, with or without a login (left as they are when not sent).
  const current = await prisma.user.findUnique({ where: { id: user.id }, select: { phone: true, departmentId: true, branchId: true } });
  const fullName = input.fullName === undefined ? user.fullName : input.fullName.trim().replace(/\s+/g, ' ').slice(0, 120);
  if (fullName.length < 2) throw new Error('Enter the person\'s full name.');
  const phone = input.phone === undefined ? current?.phone ?? null : input.phone.trim().slice(0, 40) || null;
  let departmentId = current?.departmentId ?? null;
  if (input.departmentId !== undefined && input.departmentId !== (current?.departmentId ?? '')) {
    const dept = input.departmentId ? await prisma.department.findFirst({ where: { id: input.departmentId, isActive: true, ...(current?.branchId ? { branchId: current.branchId } : { branch: { businessUnit: { organisationId: user.organisationId ?? '__none__' } } }) }, select: { id: true } }) : null;
    if (input.departmentId && !dept) throw new Error('Choose a department of their branch.');
    departmentId = dept?.id ?? null;
  }
  const changes: Record<string, { from: string | null; to: string | null }> = {};
  if (id.value !== user.employeeId) changes.employeeId = { from: user.employeeId, to: id.value };
  if (company.value !== user.companyEmail) changes.companyEmail = { from: user.companyEmail, to: company.value };
  if (fullName !== user.fullName) changes.fullName = { from: user.fullName, to: fullName };
  if (phone !== (current?.phone ?? null)) changes.phone = { from: current?.phone ? 'set' : null, to: phone ? 'set' : null };
  if (departmentId !== (current?.departmentId ?? null)) changes.departmentId = { from: current?.departmentId ?? null, to: departmentId };
  if (Object.keys(changes).length === 0) return;
  if (changes.employeeId) {
    const taken = await prisma.user.findFirst({ where: { employeeId: { equals: id.value, mode: 'insensitive' }, NOT: { id: user.id } }, select: { id: true } });
    if (taken) throw new Error(`Employee ID ${id.value} already belongs to someone else.`);
  }
  try {
    await prisma.user.update({ where: { id: user.id }, data: { employeeId: id.value, companyEmail: company.value, fullName, phone, departmentId } });
  } catch (err) {
    // Given to someone else at the same moment: the unique column refuses it.
    if (isUniqueClashOn(err, 'employeeId')) throw new Error(`Employee ID ${id.value} already belongs to someone else.`);
    throw err;
  }
  await writeAuditLog({ userId: p.userId, action: 'user.record_updated', entityType: 'User', entityId: user.id, metadata: { person: user.fullName, changes } });
  revalidatePath('/users');
  revalidatePath(`/users/${user.id}`);
}

async function tellReactivated(userId: string): Promise<void> {
  try {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { fullName: true, email: true, organisation: { select: { name: true } } } });
    if (!u || !hasLogin(u.email)) return;
    const base = portalBaseUrl();
    const m = renderWorkflowNoticeEmail({
      companyName: u.organisation?.name ?? portalConfig.organisationName, logoUrl: `${base}/brand/emblem.png`, recipientName: u.fullName,
      subject: 'Your EJO account is switched on again',
      heading: 'You can sign in again',
      intro: 'Your administrator switched your EJO account back on. Your roles are as they were.',
      next: 'Sign in with your usual password. Forgotten it? Use "Forgot password" on the sign-in page.',
      status: { label: 'Account', tone: 'success' }, url: `${base}/sign-in`, ctaLabel: 'Sign in',
    });
    await sendEmail(u.email, m.subject, m.html, undefined, { observer: false });
  } catch (err) {
    logFailure('Could not tell a person their account is switched on again', userId, err);
  }
}

/**
 * Delete a staff member: the platform administrator only (the Owner and the
 * Administrator switch people off instead). It never removes the account
 * from the database: the person goes to the Recycle bin (lib/recycle-bin/
 * server.ts, moveStaffToBinKept), hidden from Staff and unable to sign in,
 * while every job card, payment, approval and audit entry that names them
 * keeps working. Restoring from the bin brings the account back, switched
 * off. Only an account already switched off (so the last active Owner can
 * never go this way), only with its email typed to confirm and a reason;
 * never yourself, never a Platform Administrator, never the platform owner.
 */
export async function deleteStaffToRecycleBin(userId: string, confirmEmail: string, reasonRaw: string): Promise<{ email: string; days: number }> {
  await authorize('admin.users.manage', undefined, 'users.delete');
  const { p, organisationId } = await actorOrg();
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, fullName: true, email: true, isActive: true, deletedAt: true, organisationId: true, employeeId: true, roles: { select: { role: { select: { slug: true, isSuperAdmin: true, name: true } } } } } });
  // Only people of the Platform Administrator's own organisation (one with none may delete any).
  if (!user || !(await inMyOrganisation(user.organisationId)) || (organisationId && user.organisationId !== organisationId)) throw new Error(STAFF_GONE);
  const refused = deleteRefusal(staffActor(p, null), staffTarget(user));
  if (refused) {
    await writeAuditLog({ userId: p.userId, action: 'user.delete_refused', entityType: 'User', entityId: user.id, metadata: { person: user.fullName, reason: refused } });
    throw new Error(refused);
  }
  // Their email, or for someone without a login their employee ID.
  const confirm = deleteConfirmValue(user);
  if (!confirmEmailMatches(confirmEmail, confirm.value)) throw new Error(`Type the ${confirm.what} exactly (${confirm.value}) to confirm.`);
  const reason = cleanReason(reasonRaw);
  if (!reason.ok) throw new Error('Say in a few words why this account is being deleted (at least 5 characters).');
  const moved = await moveStaffToBinKept(user.id, reason.reason, p.userId);
  await writeAuditLog({
    userId: p.userId, action: 'user.moved_to_recycle_bin', entityType: 'User', entityId: user.id, organisationId: user.organisationId,
    metadata: { person: user.fullName, employeeId: user.employeeId ?? null, roles: user.roles.map((r) => r.role.name), reason: reason.reason, recycleBinItemId: moved.itemId, restorableUntil: moved.purgeAfter.toISOString() },
  });
  revalidatePath('/users');
  revalidatePath('/recycle-bin');
  return { email: user.email, days: RETENTION_DAYS() };
}

/**
 * The second step after "Delete" on Staff: from the Recycle bin, the Owner /
 * GMD (only) deletes a staff member permanently. Their sign-in (password,
 * sessions, sign-in links) and personal details (emails, phone, photo,
 * emergency contact, signature, documents, connected mailbox, Enyo's notes)
 * are erased in one transaction. The row stays, with their name and employee
 * ID only, so past job cards, parts-needed lines, approvals and the audit
 * trail still name them. It cannot be undone. Everyone else, the
 * Administrator and the platform support account included, is refused. Touches no QuickBooks
 * field and works the same with Money and the parts store switched off.
 */
export async function deleteStaffPermanently(itemId: string, confirmEmail: string, reasonRaw: string): Promise<{ person: string; employeeId: string | null }> {
  await authorize('admin.users.manage', undefined, 'users.delete_permanently');
  const { p, organisationId } = await actorOrg();
  // Asked first, before anything is looked up: nothing is revealed to anyone else.
  if (!isGmd(p)) return refuse('admin.users.manage', 'users.delete_permanently', PERMANENT_DELETE_DENIED);
  const item = itemId ? await prisma.recycleBinItem.findUnique({ where: { id: itemId }, select: { id: true, organisationId: true, entityType: true, entityId: true, snapshot: true, purgeAfter: true, restoredAt: true, purgedAt: true } }) : null;
  if (!item || item.entityType !== 'User' || !(await inMyOrganisation(item.organisationId)) || (organisationId && item.organisationId !== organisationId)) throw new Error(STAFF_GONE);
  // Only a person deleted on Staff (kept in the database) can be: an undone staff import left no account behind.
  if (!isKeptAccount(item.snapshot) && !item.purgedAt) throw new Error('This item is not a deleted staff member. Use "Remove for good" for it instead.');
  const user = await prisma.user.findUnique({ where: { id: item.entityId }, select: { id: true, fullName: true, email: true, isActive: true, deletedAt: true, organisationId: true, employeeId: true, roles: { select: { role: { select: { slug: true, isSuperAdmin: true, name: true } } } } } });
  if (!user) throw new Error(STAFF_GONE);
  const refused = permanentDeleteRefusal(p, { ...staffTarget(user), erased: isErasedEmail(user.email) }, binState(item));
  if (refused) throw new Error(refused);
  // Their employee ID (on screen for everyone), never their email.
  const confirm = permanentDeleteConfirmValue(user);
  if (!confirmEmailMatches(confirmEmail, confirm.value)) throw new Error(`Type the ${confirm.what} exactly (${confirm.value}) to confirm.`);
  const reason = cleanReason(reasonRaw);
  if (!reason.ok) throw new Error('Say in a few words why this person is being deleted permanently (at least 5 characters).');

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Claim the bin entry first: two clicks (or a restore at the same moment) erase once.
    const claim = await tx.recycleBinItem.updateMany({
      where: { id: item.id, restoredAt: null, purgedAt: null },
      // The bin keeps the name and employee ID (as the job cards do), never the email.
      data: { snapshot: Prisma.DbNull, purgedAt: now, purgedById: p.userId, label: binLabel([user.fullName, user.employeeId]), reference: user.employeeId ?? 'Staff account' },
    });
    if (claim.count !== 1) throw new Error('This person was just restored or deleted by someone else — refresh the page.');
    const still = await tx.user.updateMany({ where: { id: user.id, deletedAt: { not: null }, isActive: false }, data: { ...ERASED_USER_FIELDS, email: erasedEmail(user.id) } });
    if (still.count !== 1) throw new Error('This person is no longer in the Recycle bin — refresh the page.');
    // Sign-in records: every password, session and set-password or verification link.
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.account.deleteMany({ where: { userId: user.id } });
    await tx.verification.deleteMany({ where: { OR: [{ value: user.id }, { identifier: user.email }] } });
    // Employee contact details, signature and documents (the job title and dates stay).
    await tx.employeeDocument.deleteMany({ where: { employeeProfile: { userId: user.id } } });
    await tx.employeeProfile.updateMany({ where: { userId: user.id }, data: ERASED_PROFILE_FIELDS });
    // Their own mailbox connection (and its saved mail), writing samples and Enyo's notes about them.
    await tx.mailAccount.deleteMany({ where: { userId: user.id } });
    await tx.mailStyleSample.deleteMany({ where: { userId: user.id } });
    await tx.enyoMemory.deleteMany({ where: { userId: user.id } });
  }, { timeout: 20_000 });

  // Who, when (the entry's time) and why. Never the email: the audit trail outlives the person.
  await writeAuditLog({
    userId: p.userId, action: 'user.deleted_permanently', entityType: 'User', entityId: user.id, organisationId: user.organisationId,
    metadata: { person: user.fullName, employeeId: user.employeeId ?? null, roles: user.roles.map((r) => r.role.name), reason: reason.reason, recycleBinItemId: item.id, erased: [...ERASED_SUMMARY] },
  });
  revalidatePath('/users');
  revalidatePath('/recycle-bin');
  return { person: user.fullName, employeeId: user.employeeId ?? null };
}
