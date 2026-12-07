import { notFound } from 'next/navigation';
import { guardPage, guardRoute } from '@/lib/authz/server';
import { getStaffMember } from '@/lib/actions/users-admin';
import { deleteStaffFormAction, giveStaffLoginFormAction, setAnalyticsAccessFormAction, setStaffActiveFormAction, updateStaffRecordFormAction } from '@/lib/actions/users-admin-form-handlers';
import { SubmitButton } from '@/components/SubmitButton';
import { FormFeedbackBanner } from '@/components/FormFeedbackBanner';
import { Avatar } from '@/components/Avatar';
import { PageHeader, SectionCard } from '@/components/ui';
import { formatDateTime } from '@/lib/utils/format-date';
import { EMPLOYEE_ID_MAX } from '@/lib/employee-id';
import { COMPANY_EMAIL_MAX, NO_LOGIN_LABEL } from '@/lib/staff-rules';
import { EDITION } from '@ejo/utils/edition';

export const metadata = { title: 'Staff member' };

const field = 'w-full rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] px-3 py-2 text-sm text-[var(--ejo-text)]';
const labelCls = 'mb-1 block text-xs font-medium text-[var(--ejo-text-muted)]';
const hintCls = 'mt-1 text-[11px] text-[var(--ejo-text-muted)]';

const STATUS: Record<string, string> = {
  record_saved: 'Staff record saved. The change is on the audit trail.',
  saved: 'Saved. They have been emailed their updated access; the change is on the audit trail.',
  saved_quiet: 'Saved. The change is on the audit trail.',
  switched_off: 'Switched off. They can no longer be chosen for work, and anyone signed in is signed out. The change is on the audit trail.',
  switched_on: 'Switched back on, with the roles they had. They have been emailed that they can sign in again.',
  switched_on_quiet: 'Switched back on, with the roles they had. They can be chosen for work again.',
  login_given: 'Login given. Their welcome email is on its way, with a link to set their own password (valid 72 hours).',
  analytics_given: 'Workshop analytics given. They see Analytics in their menu from their next page.',
  analytics_removed: 'Workshop analytics removed.',
  login_given_no_email: 'Login given, but the welcome email was not sent. See Settings → Email delivery, then use “Send the welcome email again” on Staff.',
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 border-b border-[var(--ejo-border)] py-2 text-sm last:border-b-0">
      <dt className="text-[var(--ejo-text-muted)]">{label}</dt>
      <dd className="min-w-0 break-words text-right text-[var(--ejo-text)]">{children}</dd>
    </div>
  );
}

/**
 * One staff member: their employee ID, sign-in and company email, where they
 * work and their roles. The Owner and the Administrator correct the employee
 * ID and company email here, switch the account off or on and Delete (to
 * the Recycle bin). Only the Owner / GMD deletes permanently (from the
 * Recycle bin) and gives Workshop analytics.
 */
export default async function StaffMemberPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; status?: string }> }) {
  await guardRoute('/users/[id]');
  await guardPage('admin.users.manage', '/users');
  const { id } = await params;
  const { error, status } = await searchParams;
  const m = await getStaffMember(id);
  if (!m) notFound();

  return (
    <div className="w-full max-w-5xl p-4 sm:p-8">
      <PageHeader
        icon="user"
        title={m.fullName}
        description={EDITION.multiBranch ? ([m.branch, m.department].filter(Boolean).join(' · ') || 'No branch or department set') : (m.department ?? 'No department set')}
        back={{ href: '/users', label: 'Back to Staff' }}
        meta={
          <span className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-full bg-[var(--ejo-bg)] px-2.5 py-0.5 font-mono font-medium text-[var(--ejo-text)]" title="Employee ID">{m.employeeId ?? 'No employee ID'}</span>
            <span className={`rounded-full px-2.5 py-0.5 font-medium ${m.isActive ? 'bg-[var(--ejo-success)]/15 text-[var(--ejo-success)]' : 'bg-[var(--ejo-text-muted)]/10 text-[var(--ejo-text-muted)]'}`}>{m.isActive ? 'Active' : 'Switched off'}</span>
          </span>
        }
      />

      {error ? <div className="max-w-xl"><FormFeedbackBanner kind="error" message={error} /></div> : null}
      {!error && status && STATUS[status] ? <div className="max-w-xl"><FormFeedbackBanner kind="success" message={STATUS[status]!} /></div> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard icon="badge" title="Staff record">
          <div className="flex items-center gap-3 px-4 pb-2 pt-3 sm:px-5">
            <Avatar name={m.fullName} size={48} active={m.isActive} />
            <p className="min-w-0 truncate text-sm font-semibold text-[var(--ejo-text)]">{m.fullName}{m.isMe ? <span className="ml-1 text-[11px] font-normal text-[var(--ejo-text-muted)]">(you)</span> : null}</p>
          </div>
          <dl className="px-4 pb-4 sm:px-5">
            <Row label="Employee ID"><span className="font-mono">{m.employeeId ?? '—'}</span></Row>
            <Row label="Department">{m.department ?? '—'}</Row>
            <Row label="Login">{m.hasLogin ? m.email : <span data-testid="no-login">{NO_LOGIN_LABEL}</span>}</Row>
            <Row label="Company email">{m.companyEmail ?? '—'}</Row>
            <Row label="Phone">{m.phone ?? '—'}</Row>
            <Row label="Roles">{m.roles.length ? m.roles.map((r) => (r.isPlatform ? `Platform team — ${r.name}` : r.name)).join(', ') : 'No role yet'}</Row>
            {m.hasLogin ? <Row label="Last signed in">{m.lastLoginAt ? formatDateTime(m.lastLoginAt) : 'Never'}</Row> : null}
            <Row label="Added">{formatDateTime(m.createdAt)}</Row>
          </dl>
        </SectionCard>

        <SectionCard icon="key" title="Correct the record" description="The Owner and the Administrator keep these right. Every change is on the audit trail.">
          <form action={updateStaffRecordFormAction} className="space-y-4 px-4 pb-5 pt-3 sm:px-5">
            <input type="hidden" name="userId" value={m.id} /><input type="hidden" name="from" value={m.id} />
            <div>
              <label className={labelCls} htmlFor="fullName">Full name</label>
              <input id="fullName" name="fullName" required minLength={2} maxLength={120} defaultValue={m.fullName} autoComplete="off" className={field} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="phone">Phone</label>
                <input id="phone" name="phone" type="tel" maxLength={40} defaultValue={m.phone ?? ''} autoComplete="off" placeholder="Optional" className={field} />
              </div>
              <div>
                <label className={labelCls} htmlFor="departmentId">Department</label>
                <select id="departmentId" name="departmentId" defaultValue={m.departmentId ?? ''} className={field}>
                  <option value="">No department</option>
                  {m.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className={labelCls} htmlFor="employeeId">Employee ID</label>
              <input id="employeeId" name="employeeId" required minLength={2} maxLength={EMPLOYEE_ID_MAX} defaultValue={m.employeeId ?? ''} autoComplete="off" spellCheck={false} className={`${field} font-mono uppercase`} />
              <p className={hintCls}>Issued automatically; change it only to match your own staff numbers. Letters and digits, with - _ / or . between them. No two people can share one.</p>
            </div>
            <div>
              <label className={labelCls} htmlFor="companyEmail">Company email</label>
              <input id="companyEmail" name="companyEmail" type="email" maxLength={COMPANY_EMAIL_MAX} defaultValue={m.companyEmail ?? ''} autoComplete="off" placeholder="Optional" className={field} />
              <p className={hintCls}>Their company mailbox. Leave it empty if they have none.{m.hasLogin ? ` They still sign in with ${m.email}.` : ' It is not a login.'}</p>
            </div>
            <SubmitButton label="Save" pendingLabel="Saving…" className="rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-2 text-sm font-semibold text-white" />
          </form>
        </SectionCard>

        {!m.hasLogin && m.isActive ? (
          <SectionCard id="give-login" icon="key" title="Give this person a login" description="Only if they will use EJO themselves. They get a welcome email with a link to set their own password, and can then be emailed notices. Their staff record and history stay as they are.">
            <form action={giveStaffLoginFormAction} className="flex flex-wrap items-center gap-2 px-4 pb-5 pt-3 sm:px-5">
              <input type="hidden" name="userId" value={m.id} /><input type="hidden" name="from" value={m.id} />
              <label className="sr-only" htmlFor="login-email">Work email</label>
              <input id="login-email" name="email" type="email" required maxLength={200} autoComplete="off" placeholder="Their work email" className={`${field} min-w-0 flex-1`} />
              <SubmitButton label="Give login and send the welcome email" pendingLabel="Sending…" className="rounded-[var(--ejo-radius-md)] bg-[var(--ejo-primary)] px-4 py-2 text-sm font-semibold text-white" />
            </form>
          </SectionCard>
        ) : null}

        {!m.isMe && m.canSwitch ? (
          <SectionCard
            icon="lock"
            // A staff record without a login has no account to sign in to, and is never emailed.
            title={m.hasLogin ? (m.isActive ? 'Switch the account off' : 'Switch the account back on') : (m.isActive ? 'Switch this staff record off' : 'Switch this staff record back on')}
            description={m.hasLogin
              ? (m.isActive ? 'They are signed out everywhere at once and cannot sign in. Nothing they did is changed.' : 'They can sign in again with their password, with the roles they had. They are emailed to say so.')
              : (m.isActive ? 'They can no longer be chosen for work (for example as the technician on a Job Card). Nothing they did is changed.' : 'They can be chosen for work again, with the roles they had.')}
          >
            <form action={setStaffActiveFormAction} className="flex flex-wrap items-center gap-2 px-4 pb-5 pt-3 sm:px-5">
              <input type="hidden" name="userId" value={m.id} /><input type="hidden" name="from" value={m.id} /><input type="hidden" name="active" value={m.isActive ? 'false' : 'true'} />
              <input name="reason" required={m.isActive} minLength={m.isActive ? 3 : 0} maxLength={200} aria-label={m.isActive ? 'Reason for switching off' : 'Note'} placeholder={m.isActive ? 'Reason (e.g. left the company)' : 'Note (optional)'} className={`${field} min-w-0 flex-1`} />
              <SubmitButton label={m.isActive ? (m.hasLogin ? 'Switch off and sign out' : 'Switch off') : 'Switch on'} pendingLabel="…" className={`rounded-[var(--ejo-radius-md)] border px-3 py-2 text-sm font-medium ${m.isActive ? 'border-[var(--ejo-error)]/40 text-[var(--ejo-error)]' : 'border-[var(--ejo-success)]/40 text-[var(--ejo-success)]'}`} />
            </form>
          </SectionCard>
        ) : null}

        {m.canGiveAnalytics ? (
          <SectionCard id="analytics-access" icon="chart" title="Workshop analytics" description={m.hasAnalytics ? 'They can open Analytics: jobs checked in and collected, turnaround and where vehicles wait. No money.' : 'Only the Owner / GMD sees Analytics unless you give it. It shows jobs checked in and collected, turnaround and where vehicles wait. No money.'}>
            <form action={setAnalyticsAccessFormAction} className="flex flex-wrap items-center gap-2 px-4 pb-5 pt-3 sm:px-5">
              <input type="hidden" name="userId" value={m.id} /><input type="hidden" name="from" value={m.id} /><input type="hidden" name="on" value={m.hasAnalytics ? 'false' : 'true'} />
              <SubmitButton label={m.hasAnalytics ? 'Remove Workshop analytics' : 'Give Workshop analytics'} pendingLabel="Saving…" className={`rounded-[var(--ejo-radius-md)] px-4 py-2 text-sm font-semibold ${m.hasAnalytics ? 'border border-[var(--ejo-border)] text-[var(--ejo-text)]' : 'bg-[var(--ejo-primary)] text-white'}`} />
            </form>
          </SectionCard>
        ) : null}

        {/* Delete to the Recycle bin: the Owner / GMD and the Administrator. */}
        {m.canDelete ? (
          <SectionCard icon="trash" tone="error" title="Delete" description={`They go to the Recycle bin and are hidden from Staff. Job cards, ${EDITION.money ? 'payments, ' : ''}approvals and the audit trail keep their name. Restore them from the Recycle bin if this was a mistake.`}>
            {m.deleteBlocked ? (
              <p className="px-4 pb-5 pt-3 text-sm text-[var(--ejo-text-muted)] sm:px-5">{m.deleteBlocked}</p>
            ) : (
              <form action={deleteStaffFormAction} className="space-y-2 px-4 pb-5 pt-3 sm:px-5">
                <input type="hidden" name="userId" value={m.id} /><input type="hidden" name="from" value={m.id} />
                <input name="reason" required minLength={5} maxLength={300} aria-label={`Why ${m.fullName} is being deleted`} placeholder="Reason (e.g. test account, added by mistake)" className={field} />
                <input name="confirmEmail" type="text" required autoComplete="off" spellCheck={false} aria-label={`Type ${m.confirm.value} to confirm deleting ${m.fullName}`} placeholder={`Type ${m.confirm.value} to confirm`} className={field} />
                <SubmitButton label="Delete to the Recycle bin" pendingLabel="Deleting…" className="rounded-[var(--ejo-radius-md)] bg-[var(--ejo-error)] px-4 py-2 text-sm font-semibold text-white" />
              </form>
            )}
          </SectionCard>
        ) : null}
      </div>
    </div>
  );
}
