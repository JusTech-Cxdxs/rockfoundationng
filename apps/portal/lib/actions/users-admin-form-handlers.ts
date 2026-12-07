'use server';

import { redirect } from 'next/navigation';
import { friendlyError } from '@/lib/errors';
import { assignRole, removeRole, createStaffMember, giveStaffLogin, setAnalyticsAccess, setStaffActive, signOutEverywhere, resendWelcomeEmail, assignMissingEmployeeIds, deleteStaffToRecycleBin, updateStaffRecord } from './users-admin';

/** A form on a staff member's own page sends `from` = their id: the answer comes back to that page. */
function staffPage(formData: FormData): string | null {
  const from = String(formData.get('from') ?? '');
  return /^[A-Za-z0-9_-]{1,40}$/.test(from) ? `/users/${from}` : null;
}

function back(formData: FormData, error: string, status = 'saved') {
  const q = String(formData.get('q') ?? '');
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  params.set(error ? 'error' : 'status', error || status);
  redirect(`${staffPage(formData) ?? '/users'}?${params.toString()}`);
}

// "saved": their updated access was emailed to them; "saved_quiet": nothing was emailed (no login, or switched off).
export async function assignRoleFormAction(formData: FormData): Promise<void> {
  let error = '';
  let emailed = false;
  try { emailed = (await assignRole(String(formData.get('userId') ?? ''), String(formData.get('roleId') ?? ''))).emailed; } catch (err) { error = friendlyError(err, 'Could not give the role.', 'users-admin-form-handlers'); }
  back(formData, error, emailed ? 'saved' : 'saved_quiet');
}

export async function removeRoleFormAction(formData: FormData): Promise<void> {
  let error = '';
  let emailed = false;
  try { emailed = (await removeRole(String(formData.get('userId') ?? ''), String(formData.get('roleId') ?? ''))).emailed; } catch (err) { error = friendlyError(err, 'Could not remove the role.', 'users-admin-form-handlers'); }
  back(formData, error, emailed ? 'saved' : 'saved_quiet');
}

export async function createStaffMemberFormAction(formData: FormData): Promise<void> {
  const v = (k: string) => String(formData.get(k) ?? '').trim();
  let error = '';
  let sent = true;
  let login = true;
  let employeeId = '';
  try {
    const r = await createStaffMember({ fullName: v('fullName'), giveLogin: v('giveLogin') === 'yes', email: v('email'), companyEmail: v('companyEmail') || undefined, phone: v('phone') || undefined, branchId: v('branchId'), departmentId: v('departmentId') || undefined, roleId: v('roleId') || undefined });
    sent = r.emailSent || !r.login;
    employeeId = r.employeeId;
    login = r.login;
  } catch (err) {
    error = friendlyError(err, 'Could not add the person.', 'users-admin-form-handlers');
  }
  if (error) back(formData, error);
  redirect(`/users?q=${encodeURIComponent(employeeId)}&status=${!login ? 'added_no_login' : sent ? 'added' : 'added_no_email'}&id=${encodeURIComponent(employeeId)}`);
}

export async function setStaffActiveFormAction(formData: FormData): Promise<void> {
  let error = '';
  const on = formData.get('active') === 'true';
  let emailed = false;
  try {
    emailed = (await setStaffActive(String(formData.get('userId') ?? ''), on, String(formData.get('reason') ?? ''))).emailed;
  } catch (err) {
    error = friendlyError(err, 'Could not change the account.', 'users-admin-form-handlers');
  }
  // Switched off: nothing is emailed. Switched on: they are told only when they have a login.
  back(formData, error, !on ? 'switched_off' : emailed ? 'switched_on' : 'switched_on_quiet');
}

export async function signOutEverywhereFormAction(formData: FormData): Promise<void> {
  let error = '';
  try { await signOutEverywhere(String(formData.get('userId') ?? '')); } catch (err) { error = friendlyError(err, 'Could not sign the person out.', 'users-admin-form-handlers'); }
  back(formData, error, 'signed_out');
}

export async function resendWelcomeFormAction(formData: FormData): Promise<void> {
  let error = '';
  let sent = false;
  try { sent = await resendWelcomeEmail(String(formData.get('userId') ?? '')); } catch (err) { error = friendlyError(err, 'Could not send the welcome email.', 'users-admin-form-handlers'); }
  back(formData, error, sent ? 'welcome_sent' : 'welcome_failed');
}

export async function assignMissingEmployeeIdsFormAction(formData: FormData): Promise<void> {
  let error = '';
  let n = 0;
  try { n = await assignMissingEmployeeIds(); } catch (err) { error = friendlyError(err, 'Could not issue the employee IDs.', 'users-admin-form-handlers'); }
  back(formData, error, `ids_${n}`);
}

export type AddStaffState = { error: string | null; values: Record<string, string> };

/** The Add-staff form keeps what was typed when something is wrong (useActionState). */
export async function addStaffMemberAction(_prev: AddStaffState, formData: FormData): Promise<AddStaffState> {
  const v = (k: string) => String(formData.get(k) ?? '').trim();
  const values = { fullName: v('fullName'), giveLogin: v('giveLogin'), email: v('email'), companyEmail: v('companyEmail'), phone: v('phone'), branchId: v('branchId'), departmentId: v('departmentId'), roleId: v('roleId') };
  let sent = true;
  let login = true;
  let employeeId = '';
  try {
    const r = await createStaffMember({ fullName: values.fullName, giveLogin: values.giveLogin === 'yes', email: values.email, companyEmail: values.companyEmail || undefined, phone: values.phone || undefined, branchId: v('branchId'), departmentId: v('departmentId') || undefined, roleId: v('roleId') || undefined });
    sent = r.emailSent;
    login = r.login;
    employeeId = r.employeeId;
  } catch (err) {
    return { error: friendlyError(err, 'Could not add the person.', 'users-admin-form-handlers'), values };
  }
  // Found on the list by their employee ID (every new person has one).
  redirect(`/users?q=${encodeURIComponent(employeeId || values.fullName)}&status=${!login ? 'added_no_login' : sent ? 'added' : 'added_no_email'}&id=${encodeURIComponent(employeeId)}`);
}

/** Platform administrator only: the person goes to the Recycle bin (never removed from the database). */
export async function deleteStaffFormAction(formData: FormData): Promise<void> {
  let error = '';
  try {
    await deleteStaffToRecycleBin(String(formData.get('userId') ?? ''), String(formData.get('confirmEmail') ?? ''), String(formData.get('reason') ?? ''));
  } catch (err) {
    error = friendlyError(err, 'Could not delete the account.', 'users-admin-form-handlers');
  }
  // Gone from Staff: the answer is shown on the list, not on the person's page.
  if (error) back(formData, error);
  redirect('/users?status=deleted');
}

/** The Owner or an Administrator corrects the employee ID and company email. */
export async function updateStaffRecordFormAction(formData: FormData): Promise<void> {
  let error = '';
  try {
    const opt = (k: string) => (formData.has(k) ? String(formData.get(k) ?? '') : undefined);
    await updateStaffRecord(String(formData.get('userId') ?? ''), { employeeId: String(formData.get('employeeId') ?? ''), companyEmail: String(formData.get('companyEmail') ?? ''), fullName: opt('fullName'), phone: opt('phone'), departmentId: opt('departmentId') });
  } catch (err) {
    error = friendlyError(err, 'Could not save the staff record.', 'users-admin-form-handlers');
  }
  back(formData, error, 'record_saved');
}

/** "Give this person a login": their work email, and the welcome email with a set-password link. */
export async function giveStaffLoginFormAction(formData: FormData): Promise<void> {
  let error = '';
  let sent = false;
  try { sent = (await giveStaffLogin(String(formData.get('userId') ?? ''), String(formData.get('email') ?? ''))).emailSent; } catch (err) { error = friendlyError(err, 'Could not give the login.', 'users-admin-form-handlers'); }
  back(formData, error, sent ? 'login_given' : 'login_given_no_email');
}

/** The Owner / GMD gives Workshop Analytics to this person, or takes it back. */
export async function setAnalyticsAccessFormAction(formData: FormData): Promise<void> {
  let error = '';
  const on = String(formData.get('on') ?? '') === 'true';
  try { await setAnalyticsAccess(String(formData.get('userId') ?? ''), on); } catch (err) { error = friendlyError(err, 'Could not change analytics access.', 'users-admin-form-handlers'); }
  back(formData, error, on ? 'analytics_given' : 'analytics_removed');
}
