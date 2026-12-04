import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma, type Prisma } from '@ejo/database';
import { requireUser } from '@/lib/actions/workshop';
import { writeAuditLog } from '@/lib/workshop-core';
import { decide as catalogueDecide, effectiveRoles, hasBranchLens, scopeFor, type Decision, type PermissionKey, type Principal, type RecordContext, PERMISSIONS } from './catalogue';
import { isOffPermission } from '@/lib/edition';
import { moduleIsOn } from '@/lib/modules';
import { AREA_VIEW, moduleInView } from './navigation';
import { routeAllowed, ruleFor } from './routes';
import { EDITION } from '@ejo/utils/edition';

/**
 * Every server-side check in this file goes through here: a permission that
 * belongs to a module switched off (lib/edition.ts: the parts Store) is
 * refused for everyone, the platform team included, so a pasted link or a
 * direct call to a switched-off action does nothing. Switching the module
 * back on (lib/modules.ts) restores the catalogue's own decision.
 */
const OFF_IN_EDITION: Decision = { allowed: false, scope: null, reason: 'Switched off in this edition' };
function decide(p: Principal, key: PermissionKey, record?: RecordContext): Decision {
  return isOffPermission(key) ? OFF_IN_EDITION : catalogueDecide(p, key, record);
}

/**
 * Server-side enforcement of the Authorization Catalogue. Server-only (NOT a
 * 'use server' file — nothing here is callable from outside the server).
 */

/** An organisation's branches — shared across requests for five minutes
 * (branches are rarely added; a new one is reachable within minutes). */
const branchesOfOrganisation = unstable_cache(
  async (organisationId: string): Promise<string[]> =>
    (await prisma.branch.findMany({ where: { businessUnit: { organisationId } }, select: { id: true } })).map((b: { id: string }) => b.id),
  ['org-branches-v1'],
  { revalidate: 300, tags: ['org-structure'] },
);

const soleOrganisationId = unstable_cache(
  async (): Promise<string | null> => {
    const orgs = await prisma.organisation.findMany({ select: { id: true }, take: 2 });
    return orgs.length === 1 ? orgs[0]!.id : null;
  },
  ['sole-organisation-v1'],
  { revalidate: 300, tags: ['org-structure'] },
);

/** The optional roles an organisation has switched on, shared across requests
 * for a minute (switching one on or off takes effect within a minute). */
const optionalRolesOf = unstable_cache(
  async (organisationId: string): Promise<string[]> =>
    (await prisma.organisation.findUnique({ where: { id: organisationId }, select: { optionalRoles: true } }))?.optionalRoles ?? [],
  ['org-optional-roles-v1'],
  { revalidate: 60, tags: ['org-roles'] },
);

/** A person's principal, loaded once per request. */
const principalFor = cache(async (userId: string): Promise<Principal> => {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, branchId: true, departmentId: true, organisationId: true, roles: { select: { role: { select: { slug: true, isSuperAdmin: true, permissions: { select: { permission: { select: { key: true } } } } } } } } },
  });
  const isSuperAdmin = (u?.roles ?? []).some((r: { role: { isSuperAdmin: boolean } }) => r.role.isSuperAdmin);
  // The tenant fence: every branch of this person's organisation.
  // A staff account not yet placed in an organisation, while the platform has
  // exactly one: it belongs to that one (the v23 SQL makes this permanent).
  const organisationId = u?.organisationId ?? (isSuperAdmin ? null : await soleOrganisationId());
  // Fails CLOSED: a staff account with no organisation (once there is more than
  // one organisation) reaches no branch at all — never "every branch".
  const orgBranchIds = isSuperAdmin ? undefined : organisationId ? await branchesOfOrganisation(organisationId) : [];
  // Optional roles the organisation has switched off count for nothing, and
  // Front Desk covers their steps (lib/authz/catalogue.ts, effectiveRoles).
  const enabledOptional = organisationId ? await optionalRolesOf(organisationId) : [];
  const effective = effectiveRoles((u?.roles ?? []).map((r: { role: { slug: string } }) => r.role.slug), enabledOptional);
  const roles = (u?.roles ?? []).filter((r: { role: { slug: string } }) => effective.roleSlugs.includes(r.role.slug));
  // Database grants can ADD permissions the catalogue defines (scope: branch).
  const extra: Partial<Record<PermissionKey, 'BRANCH' | 'ALL' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN'>> = { ...effective.cover };
  for (const r of roles) for (const rp of r.role.permissions) if (rp.permission.key in PERMISSIONS) extra[rp.permission.key as PermissionKey] = 'BRANCH';
  return {
    userId,
    isSuperAdmin,
    organisationId,
    orgBranchIds,
    roleSlugs: effective.roleSlugs,
    branchId: u?.branchId ?? null,
    departmentId: u?.departmentId ?? null,
    extraGrants: extra,
  };
});

/**
 * Another colleague's principal — ONLY to tailor what is shown to that
 * colleague (the how-to guides that fit their own permissions in a help
 * request). Never use it to authorise the signed-in person.
 */
export async function colleaguePrincipal(userId: string): Promise<Principal> {
  return principalFor(userId);
}

/** The person the business rules run as, loaded once per request. */
export const getPrincipal = cache(async (): Promise<Principal> => {
  const user = await requireUser();
  const p = await principalFor(user.id);
  // The branch lens (headquarters roles): one branch of their own organisation, for now.
  // One workshop (EDITION.multiBranch off): no branch lens, whatever an old cookie says.
  const lens = EDITION.multiBranch ? await readBranchLens() : null;
  if (!lens || !hasBranchLens(p)) return p;
  // Only an active branch of the person's own organisation.
  if (!p.isSuperAdmin && !(p.orgBranchIds ?? []).includes(lens)) return p;
  if (await prisma.branch.count({ where: { id: lens, isActive: true } })) return { ...p, lensBranchId: lens };
  return p;
});

/**
 * Logs follow the branch lens by WHO acted: with one branch chosen, only the
 * entries of that branch's people (logs have no branch of their own).
 * Organisation-wide view: no filter.
 */
export async function lensPeopleWhere(): Promise<{ userId?: { in: string[] } }> {
  const p = await getPrincipal();
  if (!p.lensBranchId) return {};
  const people = await prisma.user.findMany({ where: { branchId: p.lensBranchId, ...(p.organisationId ? { organisationId: p.organisationId } : {}) }, select: { id: true }, take: 5000 });
  return { userId: { in: people.map((u: { id: string }) => u.id) } };
}

/**
 * The kind of branch this person belongs to, and the kind they are looking at
 * through the branch bar — for the menu (lib/authz/navigation: a plant has no
 * Inventory, a workshop has no line). Read once per request.
 */
export const getBranchView = cache(async (): Promise<{ ownBranchType: string | null; lensBranchType: string | null }> => {
  const p = await getPrincipal();
  const ids = [p.branchId, p.lensBranchId].filter((x): x is string => Boolean(x));
  if (!ids.length) return { ownBranchType: null, lensBranchType: null };
  const rows = await prisma.branch.findMany({ where: { id: { in: ids } }, select: { id: true, type: true } });
  const typeOf = (id: string | null | undefined) => rows.find((b: { id: string }) => b.id === id)?.type ?? null;
  return { ownBranchType: typeOf(p.branchId), lensBranchType: typeOf(p.lensBranchId) };
});

/**
 * An area a person's own branch does not have, opened by a pasted link or a
 * bookmark (the menu never offers it): null when the area is theirs to open,
 * otherwise their branch, so the page explains it in plain words. The same
 * rule as the menu (moduleInView). It applies to someone whose access is to
 * their own branch; a person who sees the whole organisation and has chosen
 * one branch in the branch bar is told so by the bar, with the way back.
 */
export async function areaNotAtMyBranch(moduleKey: 'workshop' | 'inventory'): Promise<{ branchName: string; branchType: string } | null> {
  // One workshop (EDITION.multiBranch off): every area is at the one workshop.
  if (!EDITION.multiBranch) return null;
  const p = await getPrincipal();
  const view = await getBranchView();
  if (view.lensBranchType || !view.ownBranchType || !p.branchId) return null;
  if (moduleInView(p, moduleKey, [AREA_VIEW[moduleKey]!], view)) return null;
  const b = await prisma.branch.findUnique({ where: { id: p.branchId }, select: { name: true } });
  return { branchName: b?.name ?? 'Your branch', branchType: view.ownBranchType };
}

/** The cookie holding the branch lens (a branch id; empty = all branches). */
export const LENS_COOKIE = 'ejo-branch-lens';

/** The lens cookie for this request; none outside a request (scheduled jobs, after()). */
async function readBranchLens(): Promise<string | null> {
  try {
    const { cookies } = await import('next/headers');
    const v = (await cookies()).get(LENS_COOKIE)?.value ?? '';
    return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

export async function can(key: PermissionKey, record?: RecordContext): Promise<Decision> {
  return decide(await getPrincipal(), key, record);
}

/** Record a refusal in the audit trail — a security signal, never noise for users. */
// Once per request: a page and its layout both guard, and render together.
const logDenied = cache(async (userId: string, key: PermissionKey, where: string, reason: string) => {
  await writeAuditLog({ userId, action: 'access.denied', entityType: 'Access', entityId: where.slice(0, 120), metadata: { permission: key, reason } }).catch(() => undefined);
});

/** Pages / layouts: refuse on the SERVER (pasted links included). */
/**
 * Every page's first line: may this person open this page (lib/authz/routes.ts)?
 * If not, "You don't have access to this page" — never the page. `pattern` is
 * the page's own route ("/workshop/job-cards/[id]"); `where` the address opened.
 */
export async function guardRoute(pattern: string, where: string = pattern): Promise<void> {
  const p = await getPrincipal();
  if (routeAllowed(p, pattern)) return;
  // A page of an area this edition switches off (money, the parts store)
  // says so — kept in QuickBooks — rather than "your role doesn't include it".
  const rule = ruleFor(pattern);
  const needs = rule?.needs ?? [];
  const off = Boolean(rule?.module && !moduleIsOn(rule.module)) || (needs.length > 0 && needs.every((k) => isOffPermission(k)));
  await logDenied(p.userId, 'workshop.view', where, off ? `Switched off in this edition: ${pattern}` : `Page not open to this role: ${pattern}`);
  redirect(`/access-denied?page=${encodeURIComponent(where.slice(0, 200))}${off ? `${needs[0] ? `&area=${encodeURIComponent(PERMISSIONS[needs[0]].label)}` : ''}&off=1` : ''}`);
}

export async function guardPage(key: PermissionKey, where: string): Promise<void> {
  const p = await getPrincipal();
  const d = decide(p, key);
  if (!d.allowed) {
    await logDenied(p.userId, key, where, d.reason);
    redirect(`/access-denied?area=${encodeURIComponent(PERMISSIONS[key].label)}${isOffPermission(key) ? '&off=1' : ''}`);
  }
}

/**
 * Pages that are about the whole organisation (Headquarters: every branch
 * side by side). Holding the permission for one's own branch is not enough —
 * the same rule as the menu, so typing the address never opens what the menu
 * does not offer.
 */
export async function guardOrganisationWide(key: PermissionKey, where: string): Promise<void> {
  const p = await getPrincipal();
  if (!isOffPermission(key) && (p.isSuperAdmin || scopeFor(p, key) === 'ALL')) return;
  await logDenied(p.userId, key, where, 'This page is for people who see the whole organisation');
  redirect(`/access-denied?area=${encodeURIComponent(EDITION.multiBranch ? 'Headquarters (the whole organisation)' : 'The whole business')}`);
}

/**
 * Pages of a module this edition switches off (lib/modules.ts: Money, the
 * parts store) that are not tied to one permission (printable invoices and
 * receipts, refunds, parts requests): refused for everyone, the platform team
 * included, exactly like a switched-off permission, so a pasted link leads to
 * "Access denied".
 */
export async function guardModule(module: 'money' | 'inventory', where: string): Promise<void> {
  if (moduleIsOn(module)) return;
  const p = await getPrincipal();
  const area = module === 'money' ? 'Money (kept in QuickBooks in this edition)' : 'Parts store (kept in QuickBooks in this edition)';
  await logDenied(p.userId, module === 'money' ? 'money.statement.view' : 'store.view', where, 'Switched off in this edition');
  redirect(`/access-denied?area=${encodeURIComponent(area)}&off=1`);
}

/**
 * Server actions of a module this edition switches off (Money, the parts
 * store) whose own checks are not tied to one of its permissions: refused
 * for everyone, so calling the action directly does nothing either.
 */
export async function requireModuleOn(module: 'money' | 'inventory', where: string): Promise<void> {
  if (moduleIsOn(module)) return;
  const p = await getPrincipal().catch(() => null);
  if (p) await logDenied(p.userId, module === 'money' ? 'money.statement.view' : 'store.view', where, 'Switched off in this edition');
  throw new Error(module === 'money' ? 'Money is not used in this edition: estimates, invoices and payments are kept in QuickBooks.' : 'The parts store is not used in this edition: stock is kept in QuickBooks.');
}

/** Pages open to people with ANY of several permissions (e.g. Deliveries:
 * the gate or the Store). Refuses on the server like guardPage. */
export async function guardAnyPage(keys: PermissionKey[], where: string): Promise<void> {
  const p = await getPrincipal();
  if (keys.some((k) => decide(p, k).allowed)) return;
  await logDenied(p.userId, keys[0]!, where, 'No role grants any of the permissions this page needs');
  redirect(`/access-denied?area=${encodeURIComponent(PERMISSIONS[keys[0]!].label)}${keys.every((k) => isOffPermission(k)) ? '&off=1' : ''}`);
}

/** The reach of the FIRST permission this person holds — for lists shared by
 * two departments (Deliveries: the gate and the Store). */
export async function firstReach(keys: PermissionKey[]): Promise<{ branchId?: string | { in: string[] } }> {
  const p = await getPrincipal();
  const k = keys.find((x) => decide(p, x).allowed);
  return k ? reachWhere(k) : { branchId: '__no_access__' };
}

/** Server actions: throw a plain message when not allowed. A module may pass
 * its own wording (e.g. "Only Store staff can record a goods receipt."). */
export async function authorize(key: PermissionKey, record?: RecordContext, where = 'action', message = 'You do not have permission to do this.'): Promise<void> {
  const p = await getPrincipal();
  const d = decide(p, key, record);
  if (!d.allowed) {
    await logDenied(p.userId, key, where, d.reason);
    throw new Error(message);
  }
}

/**
 * Workflow helpers that check ASSIGNMENT (the job's own supervisor, the
 * branch's manager for this step…) call this when they refuse, so every
 * refusal — catalogue or workflow — lands in the audit trail as
 * access.denied with the permission it was about. Always throws.
 */
export async function refuse(key: PermissionKey, where: string, message: string): Promise<never> {
  const p = await getPrincipal().catch(() => null);
  if (p) await logDenied(p.userId, key, where, 'Not the person this step is waiting on');
  throw new Error(message);
}

/** Quiet yes/no for showing or hiding a button — the SAME rule the action
 * enforces, so the screen never offers what the server would refuse. */
export async function allows(key: PermissionKey, record?: RecordContext): Promise<boolean> {
  return decide(await getPrincipal(), key, record).allowed;
}

/** Records: out of scope behaves exactly like "not found" (no existence leak). */
export async function canSeeRecord(key: PermissionKey, record: RecordContext, where: string): Promise<boolean> {
  const p = await getPrincipal();
  const d = decide(p, key, record);
  if (!d.allowed) await logDenied(p.userId, key, where, d.reason);
  return d.allowed;
}

/**
 * Lists, search and exports: turn the person's reach into a database filter,
 * so a list can never show more than the record pages would. Branch-scoped
 * people get their branch; organisation-wide people get no extra filter.
 */
/**
 * `lens: false` for one record, a write, or a person's own work: the branch
 * lens is a way of LOOKING at lists and analytics, so a record opened from a
 * link (or acted on) is never hidden by it.
 */
export async function reachWhere(key: PermissionKey, opts: { lens?: boolean } = {}): Promise<{ branchId?: string | { in: string[] } }> {
  const p = await getPrincipal();
  const d = decide(p, key);
  if (!d.allowed) return { branchId: '__no_access__' };
  if (d.scope === 'BRANCH' && p.branchId) return { branchId: p.branchId };
  // Organisation-wide, looking at one branch for now (the branch lens): that branch only.
  if (d.scope === 'ALL' && p.lensBranchId && opts.lens !== false) return { branchId: p.lensBranchId };
  // Organisation-wide (or a person with no branch): every branch of THEIR
  // organisation — never another organisation's. The platform team: all.
  return p.orgBranchIds ? { branchId: { in: p.orgBranchIds } } : {};
}

/**
 * Job Card lists: the person's reach and, for someone who sees only their own
 * work (a technician: scope ASSIGNED), only the jobs they are assigned to,
 * supervise or opened. Every list, count, search and export of Job Cards
 * uses this, so it never shows more than the Job Card page would open.
 */
export async function jobCardReach(opts: { lens?: boolean } = {}): Promise<Prisma.JobCardWhereInput> {
  const p = await getPrincipal();
  const base = (await reachWhere('workshop.job_card.view', opts)) as Prisma.JobCardWhereInput;
  const scope = scopeFor(p, 'workshop.job_card.view');
  if (scope === 'ASSIGNED') return { AND: [base, { OR: [{ assignedTechnicianId: p.userId }, { supervisorId: p.userId }, { createdById: p.userId }] }] };
  if (scope === 'OWN') return { AND: [base, { createdById: p.userId }] };
  return base;
}

/**
 * The branches of one kind within the person's reach (lib/branch-types.ts):
 * the plant pages see only assembly-plant branches, the workshop only
 * workshop branches. `branchIds` is what the lists filter on (empty: nothing
 * is shown, never someone else's data); `reason` says why it is empty, in
 * plain words, so a page can explain instead of looking broken; `lensOff`
 * is the plant branch the person could switch their lens to.
 */
export type TypedReach = {
  where: { branchId: { in: string[] } };
  branchIds: string[];
  branches: { id: string; name: string }[];
  reason: 'ok' | 'no-access' | 'no-branch-of-type' | 'lens-elsewhere';
  /** When the lens points at a branch of another kind: the branches of this kind the person could look at instead. */
  elsewhere: { id: string; name: string }[];
};
export async function typedReach(key: PermissionKey, types: readonly string[], opts: { lens?: boolean } = {}): Promise<TypedReach> {
  const p = await getPrincipal();
  const d = decide(p, key);
  const none = (reason: TypedReach['reason'], elsewhere: { id: string; name: string }[] = []): TypedReach => ({ where: { branchId: { in: [] } }, branchIds: [], branches: [], reason, elsewhere });
  if (!d.allowed) return none('no-access');
  const sel = { id: true, name: true } as const;
  const ofType = { type: { in: types as BranchTypeName[] }, isActive: true } as const;
  if (d.scope === 'BRANCH' && p.branchId) {
    const b = await prisma.branch.findMany({ where: { id: p.branchId, ...ofType }, select: sel });
    return b.length ? { where: { branchId: { in: b.map((x) => x.id) } }, branchIds: b.map((x) => x.id), branches: b, reason: 'ok', elsewhere: [] } : none('no-branch-of-type');
  }
  const mine = p.orgBranchIds ? { id: { in: p.orgBranchIds } } : {};
  const all = await prisma.branch.findMany({ where: { ...mine, ...ofType }, orderBy: { name: 'asc' }, select: sel, take: 200 });
  if (!all.length) return none('no-branch-of-type');
  if (d.scope === 'ALL' && p.lensBranchId && opts.lens !== false) {
    const b = all.filter((x) => x.id === p.lensBranchId);
    if (!b.length) return none('lens-elsewhere', all.map((x) => ({ id: x.id, name: x.name })));
    return { where: { branchId: { in: b.map((x) => x.id) } }, branchIds: b.map((x) => x.id), branches: b, reason: 'ok', elsewhere: [] };
  }
  return { where: { branchId: { in: all.map((x) => x.id) } }, branchIds: all.map((x) => x.id), branches: all, reason: 'ok', elsewhere: [] };
}
type BranchTypeName = 'WORKSHOP' | 'HEAD_OFFICE' | 'WAREHOUSE';

/** A branch id from a request is usable for this area only if it is in the person's reach AND of a fitting kind. */
export async function typedBranchWithinReach(key: PermissionKey, types: readonly string[], branchId: string | null | undefined): Promise<{ id: string; name: string } | null> {
  if (!branchId) return null;
  const r = await typedReach(key, types, { lens: false });
  return r.branches.find((b) => b.id === branchId) ?? null;
}

/** Records owned by an organisation directly (customers, staff, roles,
 * broadcasts, warranty providers and policies): the person's own
 * organisation; the platform team sees all. */
export async function orgWhere(): Promise<{ organisationId?: string }> {
  const p = await getPrincipal();
  if (p.isSuperAdmin) return {};
  return { organisationId: p.organisationId ?? '__no_organisation__' };
}

/** Organisation-owned reference data that existed before multi-organisation
 * support (warranty providers and policies): the person's organisation, or
 * not yet assigned (filled in by the v23 SQL — no row stays unassigned once a
 * second organisation exists). Wrapped in AND so it never clashes with a
 * query's own OR. */
export async function orgOwned(): Promise<{ AND?: { OR: ({ organisationId: string } | { organisationId: null })[] }[] }> {
  const p = await getPrincipal();
  if (p.isSuperAdmin) return {};
  return { AND: [{ OR: [{ organisationId: p.organisationId ?? '__no_organisation__' }, { organisationId: null }] }] };
}

/** The organisation a new record belongs to: the person's own (for the
 * platform team, the organisation of the branch they are working in). */
export async function myOrganisationId(): Promise<string | null> {
  const p = await getPrincipal();
  if (p.organisationId) return p.organisationId;
  const { getWorkshopBranchId } = await import('@/lib/workshop-core');
  const b = await prisma.branch.findUnique({ where: { id: await getWorkshopBranchId() }, select: { businessUnit: { select: { organisationId: true } } } }).catch(() => null);
  return b?.businessUnit.organisationId ?? null;
}

/** People of the organisation this person is ACTING for — their own; for
 * the platform team, the organisation of the branch they are working in.
 * Used for "who gets told" (gate staff, heads), never to widen what is seen. */
export async function actingOrgWhere(): Promise<{ organisationId?: string }> {
  const org = await myOrganisationId();
  return org ? { organisationId: org } : {};
}

/** Whether a directly-owned record belongs to the person's organisation. */
export async function inMyOrganisation(organisationId: string | null | undefined): Promise<boolean> {
  const p = await getPrincipal();
  return p.isSuperAdmin || (Boolean(organisationId) && organisationId === p.organisationId);
}

/** A record (with its branch) — or null when it is outside this person's reach. */
export async function seeOrNull<T extends { branchId?: string | null }>(key: PermissionKey, rec: T | null, where: string): Promise<T | null> {
  if (!rec) return null;
  return (await canSeeRecord(key, { branchId: rec.branchId ?? null }, where)) ? rec : null;
}

/** A list asked for one branch: honoured only when that branch is within
 * reach — a branch-scoped person asking for another branch gets nothing. */
export async function branchWithinReach(key: PermissionKey, branchId: string): Promise<string> {
  return decide(await getPrincipal(), key, { branchId }).allowed ? branchId : '__no_access__';
}

/** The parent record's branch and people — read once per request, however
 * many panels of a page check it (a Job Card page asks ~10 times). */
const jobCardParent = cache(async (id: string) => prisma.jobCard.findUnique({ where: { id }, select: { branchId: true, supervisorId: true, assignedTechnicianId: true, createdById: true } }));

/** Assignment-aware check on a Job Card, using the record itself. */
export async function authorizeOnJobCard(key: PermissionKey, jobCardId: string, where: string): Promise<void> {
  const j = await jobCardParent(jobCardId);
  if (!j) throw new Error('This record no longer exists — refresh the page.');
  await authorize(key, { branchId: j.branchId, assigneeIds: [j.supervisorId, j.assignedTechnicianId], ownerIds: [j.createdById] }, where);
}

/** The message for a record the person may not see. Deliberately the same
 * as "not found": it never confirms that someone else's record exists. */
export const NOT_AVAILABLE = 'This record is not available — it may have been removed, or it is outside what you can see.';

/**
 * Reads of anything that hangs off a Job Card (payments,
 * refunds, estimates, requests, audit trails …) check the PARENT record:
 * its branch must be within the person's reach for `key` (default: viewing
 * Job Cards). Refusals are audited as access.denied.
 */
export async function seeJobCard(jobCardId: string, where: string, key: PermissionKey = 'workshop.job_card.view'): Promise<void> {
  const j = jobCardId ? await jobCardParent(jobCardId) : null;
  // Assignment-aware: a technician sees the jobs given to them (and ones they opened), nothing else.
  if (!j || !(await canSeeRecord(key, { branchId: j.branchId, assigneeIds: [j.supervisorId, j.assignedTechnicianId], ownerIds: [j.createdById] }, where))) throw new Error(NOT_AVAILABLE);
}

/** Records that belong to a branch directly (parts, goods receipts, slips …). */
export async function seeBranch(key: PermissionKey, branchId: string | null | undefined, where: string): Promise<void> {
  if (!(await canSeeRecord(key, { branchId: branchId ?? null }, where))) throw new Error(NOT_AVAILABLE);
}

/** A customer's vehicle: the customer must belong to the person's organisation. */
export async function seeVehicle(vehicleId: string, where: string): Promise<void> {
  const v = vehicleId ? await prisma.customerVehicle.findUnique({ where: { id: vehicleId }, select: { customer: { select: { organisationId: true } } } }) : null;
  if (!v || !(await inMyOrganisation(v.customer.organisationId))) {
    if (v) await logDenied((await getPrincipal()).userId, 'workshop.view', where, 'outside organisation');
    throw new Error(NOT_AVAILABLE);
  }
}

/** A Store part: its branch must be within reach for viewing the Store. */
export async function seePart(partId: string, where: string): Promise<void> {
  const p = partId ? await prisma.part.findUnique({ where: { id: partId }, select: { branchId: true } }) : null;
  if (!p) throw new Error(NOT_AVAILABLE);
  await seeBranch('store.view', p.branchId, where);
}

/** Records more than one department legitimately opens (a parts request: the
 * workshop and the Store; an outside purchase: the workshop, Store and
 * Finance) — visible when ANY of the keys reaches its branch. */
export async function seeBranchAnyOf(keys: PermissionKey[], branchId: string | null | undefined, where: string): Promise<void> {
  for (const key of keys.slice(0, -1)) if (await allows(key, { branchId: branchId ?? null })) return;
  await seeBranch(keys[keys.length - 1]!, branchId, where);
}

/** Branch-owned records (parts, rooms, goods receipts …) of the person's own
 * organisation; the platform team: all. */
export async function partsOfMyOrganisation(): Promise<{ branch?: { businessUnit: { organisationId: string } } }> {
  const p = await getPrincipal();
  if (p.isSuperAdmin) return {};
  return { branch: { businessUnit: { organisationId: p.organisationId ?? '__no_organisation__' } } };
}

/** Same filter, named for what it is when it is not about parts. */
export const branchOwnedByMyOrganisation = partsOfMyOrganisation;

/** For pages: is this Job Card there AND within reach?
 * Lets a page show "not found" up front for a stale, mistyped or
 * out-of-reach id, before loading its parts (each of which checks again). */
export async function jobCardVisible(id: string, where: string): Promise<boolean> {
  const j = id ? await jobCardParent(id) : null;
  return Boolean(j) && canSeeRecord('workshop.job_card.view', { branchId: j!.branchId, assigneeIds: [j!.supervisorId, j!.assignedTechnicianId], ownerIds: [j!.createdById] }, where);
}
