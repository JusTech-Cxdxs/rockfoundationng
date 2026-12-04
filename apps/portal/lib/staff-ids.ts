/**
 * Employee IDs from the database: the next free number, and the backfill
 * that gives one to every staff member who has none. Server-only (NOT a
 * 'use server' file). Deliberately free of '@/…' imports and of Next.js, so
 * the database seed and command-line set-up scripts can call it too:
 *
 *   import { backfillEmployeeIds } from '../../../apps/portal/lib/staff-ids';
 *   await backfillEmployeeIds(prisma);
 *
 * Numbers follow the Job Card rule (lib/integrity-core.ts): "latest + 1",
 * the unique column refusing a duplicate, and the attempt re-run with the
 * next number. The backfill only fills an EMPTY employee ID (compare and
 * set), so it is safe to run any number of times, from several places at
 * once.
 *
 *   One workshop (EDITION.multiBranch off, the default)
 *                     ORG-NNNN         (RFA-0001), numbered per organisation
 *   Several branches  ORG-BRANCH-NNNN  (RFA-OTA-0007), numbered per branch
 *   Without a branch  ORG-NNNN         (RFA-0001), numbered per organisation
 *
 * IDs already issued are never changed.
 */
import type { Prisma, PrismaClient } from '@ejo/database';
import { EDITION } from '@ejo/utils/edition';
import { nextEmployeeIdAfter, organisationEmployeeIdPrefix, uniqueBranchPrefixes } from './employee-id';
import { isUniqueClashOn, numberClashPause, NUMBER_CLASH_TRIES } from './integrity-core';

type Db = PrismaClient | Prisma.TransactionClient;

/** The highest number already issued under this prefix, read in the database. */
async function highestWithPrefix(db: Db, prefix: string): Promise<string | null> {
  const rows = await db.$queryRaw<{ max: number | null }[]>`
    SELECT MAX(CAST(SUBSTRING("employeeId" FROM '([0-9]{1,9})$') AS INTEGER)) AS max
    FROM "users" WHERE "employeeId" ~ ${`^${prefix}-[0-9]{1,9}$`}`;
  const max = Number(rows[0]?.max ?? 0);
  return max > 0 ? `${prefix}-${max}` : null;
}

/** The prefix for a person: their branch's, or the organisation's when they have no branch. */
export async function employeeIdPrefixFor(db: Db, where: { branchId?: string | null; organisationId?: string | null }): Promise<string> {
  if (where.branchId && !EDITION.multiBranch) {
    // One workshop: every staff member is numbered RFA-0001, RFA-0002, … whatever branch row they sit on.
    const b = await db.branch.findUnique({ where: { id: where.branchId }, select: { businessUnit: { select: { organisation: { select: { name: true } } } } } });
    if (b) return organisationEmployeeIdPrefix(b.businessUnit.organisation.name);
  }
  if (where.branchId && EDITION.multiBranch) {
    const branch = await db.branch.findUnique({ where: { id: where.branchId }, select: { businessUnit: { select: { organisationId: true, organisation: { select: { name: true } } } } } });
    if (!branch) throw new Error('That branch no longer exists.');
    // Every branch of the organisation, oldest first: two branches whose names
    // give the same code are told apart (the newer one gets a digit), and an
    // existing branch's code never changes.
    const siblings = await db.branch.findMany({ where: { businessUnit: { organisationId: branch.businessUnit.organisationId } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true, code: true } });
    return uniqueBranchPrefixes(branch.businessUnit.organisation.name, siblings).get(where.branchId)!;
  }
  if (!where.organisationId) throw new Error('A staff member needs an organisation before they can have an employee ID.');
  const org = await db.organisation.findUnique({ where: { id: where.organisationId }, select: { name: true } });
  if (!org) throw new Error('That organisation no longer exists.');
  return organisationEmployeeIdPrefix(org.name);
}

/** The next free employee ID for a person placed here. The caller retries on a clash (unique column). */
export async function nextEmployeeIdIn(db: Db, where: { branchId?: string | null; organisationId?: string | null }): Promise<string> {
  const prefix = await employeeIdPrefixFor(db, where);
  return nextEmployeeIdAfter(prefix, [await highestWithPrefix(db, prefix)]);
}

/** Staff who should have an employee ID and have none: placed in an organisation, not in the Recycle bin, not the platform team. */
export function missingEmployeeIdWhere(scope: { organisationId?: string | null; branchId?: string | null } = {}): Prisma.UserWhereInput {
  return {
    employeeId: null,
    deletedAt: null,
    organisationId: scope.organisationId ?? { not: null },
    ...(scope.branchId ? { branchId: scope.branchId } : {}),
    NOT: { roles: { some: { role: { isSuperAdmin: true } } } },
  };
}

/**
 * Gives an employee ID to every staff member in scope who has none, oldest
 * account first. Idempotent and safe to run concurrently: each ID is written
 * only where the column is still empty, and a number someone else took a
 * moment earlier is simply retried with the next one. Returns how many were
 * given (0 when everyone already has one). At most `limit` people per call.
 */
export async function backfillEmployeeIds(db: PrismaClient, scope: { organisationId?: string | null; branchId?: string | null; limit?: number } = {}): Promise<{ given: number; ids: { userId: string; employeeId: string }[] }> {
  const missing = await db.user.findMany({
    where: missingEmployeeIdWhere(scope),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, organisationId: true, branchId: true },
    take: Math.max(1, Math.min(scope.limit ?? 500, 2000)),
  });
  const ids: { userId: string; employeeId: string }[] = [];
  for (const u of missing) {
    for (let attempt = 1; ; attempt++) {
      const employeeId = await nextEmployeeIdIn(db, { branchId: u.branchId, organisationId: u.organisationId });
      try {
        const { count } = await db.user.updateMany({ where: { id: u.id, employeeId: null }, data: { employeeId } });
        if (count === 1) ids.push({ userId: u.id, employeeId });
        break;
      } catch (err) {
        if (attempt < NUMBER_CLASH_TRIES && isUniqueClashOn(err, 'employeeId')) { await numberClashPause(attempt); continue; }
        throw err;
      }
    }
  }
  return { given: ids.length, ids };
}
