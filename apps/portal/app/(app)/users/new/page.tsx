import { guardPage, guardRoute } from '@/lib/authz/server';
import { rolesForNewStaff, staffPlacementOptions } from '@/lib/actions/users-admin';
import { ROLE_DESCRIPTIONS } from '@/lib/authz/catalogue';
import { AddStaffForm } from '@/components/AddStaffForm';
import { Icon, PageHeader, SectionCard } from '@/components/ui';
import { EDITION } from '@ejo/utils/edition';

export const metadata = { title: 'Add a staff member' };

/**
 * Adding a person has its own page: three clear steps on the left, and on the
 * right what happens when they are added — nothing squeezed above the list of
 * people, nothing drawn over it.
 */
export default async function AddStaffPage() {
  await guardRoute('/users/new');
  await guardPage('admin.users.manage', '/users');
  const [roles, placement] = await Promise.all([rolesForNewStaff(), staffPlacementOptions()]);
  const branchName = new Map(placement.branches.map((b) => [b.id, b.name]));
  // `login`: shown only while "Give this person a login" is ticked (true), or only while it is not (false).
  const next: { icon: 'badge' | 'mail' | 'key' | 'history' | 'user'; title: string; text: string; login?: boolean }[] = [
    EDITION.multiBranch
      ? { icon: 'badge', title: 'An employee ID is issued', text: 'Automatically, from the branch: organisation, branch and a number. The Owner or the Administrator can correct it later on their page under Staff.' }
      : { icon: 'badge', title: 'An employee ID is issued', text: 'Automatically: the organisation\'s letters and the next number. The Owner or the Administrator can correct it later on their page under Staff.' },
    { icon: 'user', title: 'A staff record only', text: 'They can be named on job cards. They cannot sign in and are never emailed. Give them a login later from their page if they need one.', login: false },
    { icon: 'mail', title: 'A welcome email goes to them', text: EDITION.multiBranch ? 'Their employee ID, role, branch, exactly what they may do, the house rules, and a link to set their own password (valid 72 hours).' : 'Their employee ID, role, exactly what they may do, the house rules, and a link to set their own password (valid 72 hours).', login: true },
    { icon: 'key', title: 'They choose their own password', text: 'You never see it and it is never emailed. If the link runs out, send the welcome again from their card.', login: true },
    { icon: 'history', title: 'It is all on record', text: 'Adding them, every role change and every switch-off is in the audit trail, and they are emailed whenever their access changes.', login: true },
    { icon: 'history', title: 'It is all on record', text: 'Adding them, every role change and every switch-off is in the audit trail.', login: false },
  ];
  return (
    <div className="w-full max-w-6xl p-4 sm:p-8">
      <PageHeader
        icon="user-plus"
        title="Add a staff member"
        description={!EDITION.multiBranch ? 'Their details, their department and their role. A login is optional.' : placement.branchLocked ? `To ${branchName.get(placement.branchLocked) ?? 'your branch'}. Administrator roles are given by headquarters.` : 'To any branch of the organisation.'}
        back={{ href: '/users', label: 'Back to Staff' }}
      />
      {/* What happens follows the "Give this person a login" box as it is ticked or not (no welcome email without a login). */}
      <style>{'[data-add-staff] [data-login="true"]{display:none}[data-add-staff]:has(input[name="giveLogin"]:checked) [data-login="true"]{display:flex}[data-add-staff]:has(input[name="giveLogin"]:checked) [data-login="false"]{display:none}'}</style>
      <div data-add-staff="" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div id="add-staff">
          <AddStaffForm
            branchLocked={placement.branchLocked}
            oneWorkshop={Boolean(placement.oneWorkshop)}
            lockedBranchName={placement.branchLocked ? branchName.get(placement.branchLocked) : undefined}
            branches={placement.branches.map((b) => ({ value: b.id, label: b.name }))}
            departments={placement.departments.map((d) => ({ value: d.id, label: d.name, branchId: d.branchId }))}
            roles={roles.filter((r) => !r.isPlatform).map((r) => ({ value: r.id, label: r.name, description: ROLE_DESCRIPTIONS[r.slug] }))}
          />
        </div>
        <aside className="space-y-4 ejo-side-panel-lg">
          <SectionCard icon="info" title="When you add them">
            <ol className="space-y-4">
              {next.map((s) => (
                <li key={`${s.title}-${String(s.login)}`} className="flex gap-3" data-login={s.login === undefined ? undefined : String(s.login)}>
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--ejo-primary)]/10 text-[var(--ejo-primary)]" aria-hidden="true"><Icon name={s.icon} size={14} /></span>
                  <span className="min-w-0"><span className="block text-sm font-medium text-[var(--ejo-text)]">{s.title}</span><span className="block text-xs leading-relaxed text-[var(--ejo-text-muted)]">{s.text}</span></span>
                </li>
              ))}
            </ol>
          </SectionCard>
          <p className="rounded-[var(--ejo-radius-md)] border border-[var(--ejo-border)] bg-[var(--ejo-bg)] p-3 text-xs leading-relaxed text-[var(--ejo-text-muted)]">Someone leaving? Switch them off from their card on Staff: anyone signed in is signed out at once, and nothing they did is changed.</p>
        </aside>
      </div>
    </div>
  );
}
