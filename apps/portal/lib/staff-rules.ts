/**
 * Staff records: the rules, pure (no database), unit-tested in
 * tests/staff-records.test.ts. lib/actions/users-admin.ts asks these before
 * it changes anything, after authorize('admin.users.manage') has passed.
 *
 *  • Switching a person off (and back on): anyone who manages staff — the
 *    Owner and the Administrator — but never themselves, never the platform
 *    owner, never a platform-team member (unless they are platform team), and
 *    an Owner only by another Owner. "Never the last active Owner" is counted
 *    in the database, under a lock, when the change is made.
 *  • Deleting a person: the platform administrator only. It sends the account
 *    to the Recycle bin (it is never removed from the database), only once it
 *    is switched off, never their own account, never a platform-team member.
 */

export const OWNER_SLUG = 'owner';
/** The roles a branch-scoped administrator may not switch on or off. */
export const ADMIN_ROLE_SLUGS = ['owner', 'chairman', 'administrator'];

export type StaffActor = {
  userId: string;
  isSuperAdmin: boolean;
  roleSlugs: string[];
  /** Manages one branch only (a custom role given user management for its branch). */
  branchOnly: boolean;
};

export type StaffTarget = {
  id: string;
  roleSlugs: string[];
  /** Holds the Platform Administrator role. */
  isPlatform: boolean;
  /** The account named in PLATFORM_OWNER_EMAIL. */
  isPlatformOwner: boolean;
  isActive: boolean;
  /** In the Recycle bin. */
  deleted: boolean;
};

export const STAFF_GONE = 'That person no longer exists — refresh the page.';

/** Why this actor may NOT switch this person off (active = false) or back on — or null when they may. */
export function activeChangeRefusal(actor: StaffActor, target: StaffTarget, active: boolean): string | null {
  if (target.isPlatform && !actor.isSuperAdmin) return STAFF_GONE;
  if (target.deleted) return 'This account is in the Recycle bin. Restore it from the Recycle bin first.';
  if (target.id === actor.userId) return active ? 'You cannot switch your own account on or off.' : 'You cannot switch off your own account.';
  if (target.isPlatformOwner) return "The platform owner's account cannot be switched off.";
  if (actor.branchOnly && target.roleSlugs.some((s) => ADMIN_ROLE_SLUGS.includes(s))) return 'Only the Owner can switch an Owner or Administrator on or off.';
  if (!actor.isSuperAdmin && !actor.roleSlugs.includes(OWNER_SLUG) && target.roleSlugs.includes(OWNER_SLUG)) return 'Only the Owner can switch another Owner on or off.';
  return null;
}

/** Why this actor may NOT send this person to the Recycle bin — or null when they may. */
export function deleteRefusal(actor: StaffActor, target: StaffTarget): string | null {
  if (!actor.isSuperAdmin) return 'Only the platform administrator can delete a staff member.';
  if (target.deleted) return 'This account is already in the Recycle bin.';
  if (target.id === actor.userId) return 'You cannot delete your own account.';
  if (target.isPlatform) return 'A Platform Administrator cannot be deleted.';
  if (target.isPlatformOwner) return "The platform owner's account cannot be deleted.";
  if (target.isActive) return 'Switch the account off first, then delete it.';
  return null;
}

/** Whether the Delete button is shown at all: the platform administrator only (the Owner and the Administrator never see it). */
export function showsDeleteButton(actor: Pick<StaffActor, 'isSuperAdmin'>): boolean {
  return actor.isSuperAdmin;
}

/**
 * Switching off (or deleting) this person would leave a role it guards with
 * nobody active: the business's last active Owner, or the platform's last
 * active Platform Administrator. `othersActive` is the count of OTHER active
 * holders of that role, read under the role lock.
 */
export function lastHolderRefusal(role: { slug: string; isSuperAdmin: boolean }, othersActive: number): string | null {
  if (othersActive > 0) return null;
  if (role.isSuperAdmin) return 'This is the last active Platform Administrator.';
  if (role.slug === OWNER_SLUG) return 'This is the business\'s last active Owner. Give the role to someone else first.';
  return null;
}

// ── Company email ─────────────────────────────────────────────────────

export const COMPANY_EMAIL_MAX = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The optional company email: trimmed and in small letters; empty clears it
 * (null). It is only a contact address — the person still signs in with
 * their sign-in email.
 */
export function cleanCompanyEmail(raw: unknown): { ok: true; value: string | null } | { ok: false; message: string } {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!value) return { ok: true, value: null };
  if (value.length > COMPANY_EMAIL_MAX) return { ok: false, message: 'That company email address is too long.' };
  if (!EMAIL.test(value)) return { ok: false, message: `“${value.slice(0, 80)}” is not an email address.` };
  return { ok: true, value };
}
