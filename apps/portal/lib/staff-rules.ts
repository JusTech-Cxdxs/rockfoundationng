import { EDITION } from '@ejo/utils/edition';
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
 *  • Deleting a person permanently: the platform administrator only, from the
 *    Recycle bin, after typing the person's email. Their sign-in and personal
 *    details are erased; the row stays with their name and employee ID, so
 *    past job cards, parts lines, approvals and the audit trail still name
 *    them. Never a platform-team member, never the platform owner.
 */

export const OWNER_SLUG = 'owner';
/** The roles a branch-scoped administrator may not switch on or off. */
// Only the Owner gives or takes these (Analytics access included: the GMD decides who sees analytics).
export const ADMIN_ROLE_SLUGS = ['owner', 'chairman', 'administrator', 'analytics-access'];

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
  if (!mayDeleteStaff(actor)) return DELETE_DENIED;
  if (target.deleted) return 'This account is already in the Recycle bin.';
  if (target.id === actor.userId) return 'You cannot delete your own account.';
  if (target.isPlatform) return 'A Platform Administrator cannot be deleted.';
  if (target.isPlatformOwner) return "The platform owner's account cannot be deleted.";
  if (!isGmd(actor) && target.roleSlugs.some((s) => ADMIN_ROLE_SLUGS.includes(s))) return 'Only the Owner / GMD can delete an Owner, Chairman or Administrator.';
  if (target.isActive) return 'Switch the account off first, then delete it.';
  return null;
}

/** The Owner / GMD (or, with EDITION.platformSupportLimited off, the platform team as before). */
export function isGmd(actor: Pick<StaffActor, 'isSuperAdmin' | 'roleSlugs'>): boolean {
  return actor.roleSlugs.includes(OWNER_SLUG) || (actor.isSuperAdmin && !EDITION.platformSupportLimited);
}

/** Delete to the Recycle bin (restorable): the Owner / GMD and the Administrator, who keep the staff records. */
export function mayDeleteStaff(actor: Pick<StaffActor, 'isSuperAdmin' | 'roleSlugs'>): boolean {
  return isGmd(actor) || actor.roleSlugs.includes('administrator');
}
export const DELETE_DENIED = 'Only the Owner / GMD or the Administrator can delete a staff member.';

/** Whether the Delete button is shown at all. */
export function showsDeleteButton(actor: Pick<StaffActor, 'isSuperAdmin' | 'roleSlugs'>): boolean {
  return mayDeleteStaff(actor);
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

// ── Permanent deletion (from the Recycle bin) ─────────────────────────

/** What the Owner, the Administrator and anyone else is told: the action is not theirs. */
export const PERMANENT_DELETE_DENIED = 'Access denied. Only the Owner / GMD can delete a staff member permanently.';

/** Where the person's Recycle bin entry stands (lib/recycle-bin/rules.ts binState). */
export type BinEntryState = 'IN_BIN' | 'EXPIRED' | 'RESTORED' | 'PURGED';

/**
 * Why this actor may NOT delete this person permanently — or null when they
 * may. The person must be in the Recycle bin (switched off and deleted from
 * Staff first); the restore period may have run out.
 */
export function permanentDeleteRefusal(actor: Pick<StaffActor, 'userId' | 'isSuperAdmin' | 'roleSlugs'>, target: StaffTarget & { erased: boolean }, entry: BinEntryState): string | null {
  if (!isGmd(actor)) return PERMANENT_DELETE_DENIED;
  if (target.id === actor.userId) return 'You cannot delete your own account.';
  if (target.isPlatform) return 'The Platform support account can never be deleted.';
  if (target.isPlatformOwner) return "The platform owner's account can never be deleted.";
  if (target.erased || entry === 'PURGED') return 'This person has already been deleted permanently.';
  if (entry === 'RESTORED') return 'This person was restored from the Recycle bin. Delete them from Staff again first.';
  if (!target.deleted || target.isActive) return 'Only a person in the Recycle bin can be deleted permanently.';
  return null;
}

/** The typed email matches the person's sign-in email (spaces and capital letters do not matter). */
export function confirmEmailMatches(typed: unknown, email: string): boolean {
  return typeof typed === 'string' && typed.trim().length > 0 && typed.trim().toLowerCase() === email.trim().toLowerCase();
}

/**
 * The sign-in email after permanent deletion. The column must stay filled
 * and unique, so it holds an address that can never receive mail (the
 * .invalid ending is reserved for exactly this) and names no one.
 */
export function erasedEmail(userId: string): string {
  return `deleted-${userId}@deleted.invalid`;
}
export function isErasedEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && /^deleted-[^@\s]+@deleted\.invalid$/i.test(email.trim());
}

/** The person's details that are erased (the row keeps its name and employee ID). */
export const ERASED_USER_FIELDS = {
  companyEmail: null,
  phone: null,
  photoUrl: null,
  image: null,
  whatsappOptIn: false,
  whatsappOptInAt: null,
  whatsappOptInById: null,
  emailVerified: false,
  isActive: false,
} as const;

/** Their employee contact details on the HR profile (the job title and dates stay). */
export const ERASED_PROFILE_FIELDS = {
  emergencyContactName: null,
  emergencyContactRelationship: null,
  emergencyContactPhone: null,
  signatureUrl: null,
} as const;

/** In plain words, for the confirmation and the audit trail. */
export const ERASED_SUMMARY = [
  'sign-in email, company email, phone and photo',
  'emergency contact, signature and staff documents',
  'password, sessions and sign-in links',
  'connected mailbox and Enyo notes about them',
] as const;

// ── Staff records without a login ─────────────────────────────────────
//
// Every staff member has a staff record (name, role, department, phone,
// employee ID) whether or not they sign in. A person without a login keeps a
// placeholder sign-in address on the reserved ".invalid" domain: nothing is
// ever sent to it, nobody can sign in with it, and it is never shown.
// "Give this person a login" replaces it with their real email.

/** The placeholder sign-in address of a staff member without a login. */
export function noLoginEmail(token: string): string {
  return `nologin-${token.toLowerCase().replace(/[^a-z0-9]/g, '')}@staff.invalid`;
}
/** Any address on the reserved ".invalid" domain: no login, or deleted permanently. */
export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && /^[^@\s]+@[^@\s]+\.invalid$/i.test(email.trim());
}
/** Whether this person can sign in (and so be emailed). */
export function hasLogin(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().length > 0 && !isPlaceholderEmail(email);
}
/** What is shown instead of a placeholder address. */
export const NO_LOGIN_LABEL = 'No login';

/**
 * What an administrator types to confirm deleting a person: their email when
 * they have a login, otherwise their employee ID (or, with none, their name).
 */
export function deleteConfirmValue(u: { email: string; employeeId?: string | null; fullName: string }): { value: string; what: string } {
  if (hasLogin(u.email)) return { value: u.email, what: 'email' };
  if (u.employeeId) return { value: u.employeeId, what: 'employee ID' };
  return { value: u.fullName, what: 'full name' };
}

/**
 * What the Owner / GMD types to delete a person permanently (Recycle bin):
 * their employee ID, which is on screen for everyone, with or without a
 * login (with none, their full name). Never an email address.
 */
export function permanentDeleteConfirmValue(u: { employeeId?: string | null; fullName: string }): { value: string; what: string } {
  if (u.employeeId) return { value: u.employeeId, what: 'employee ID' };
  return { value: u.fullName, what: 'full name' };
}

/** A label or line with any placeholder (".invalid") address taken out: a staff record without a login never shows it. */
export function withoutPlaceholderEmails(text: string): string {
  return text.split(' · ').filter((part) => !isPlaceholderEmail(part)).join(' · ').replace(/\S+@\S+\.invalid\b/gi, '').replace(/\s{2,}/g, ' ').trim();
}
