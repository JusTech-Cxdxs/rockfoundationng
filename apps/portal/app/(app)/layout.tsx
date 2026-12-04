import { signedInSession } from '@/lib/session';
import { Suspense, type ReactNode } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from '@ejo/database';
import { getBranchView, getPrincipal } from '@/lib/authz/server';
import { navigationFor } from '@/lib/authz/navigation';
import { AppShell } from '@/components/AppShell';
import { NotificationProvider } from '@/components/NotificationProvider';
import { OfflineNotice } from '@/components/OfflineNotice';
import { portalConfig } from '@/lib/site-config';
import { decide, primaryRoleLabel, isOwnerRole } from '@/lib/authz/catalogue';
import { EnyoPanel } from '@/components/enyo/EnyoPanel';
import { NavProgress } from '@/components/NavProgress';
import { SelectSearch } from '@/components/SelectSearch';
import { BranchLensBar } from '@/components/BranchLensBar';
import { getBranchLensOptions } from '@/lib/actions/branch-lens';
import { EDITION } from '@ejo/utils/edition';

/**
 * Signed-in shell. The user's name and role come from Prisma (`fullName`),
 * not Better Auth's session.user, whose `name` field our User model doesn't
 * have. Notifications and the marquee are fetched once here for every page.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await signedInSession();
  if (!session?.user?.id) {
    // A cookie the server no longer accepts (session ended): clear it, then sign in —
    // never a /login ↔ /dashboard loop with the middleware.
    redirect('/signed-out');
  }

  // The person and their permissions are read in parallel (one round trip, not two).
  const [userResult, principalResult] = await Promise.allSettled([prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      fullName: true,
      isActive: true,
      organisationId: true,
      organisation: { select: { name: true } },
      roles: { select: { role: { select: { name: true, slug: true, isSuperAdmin: true } } } },
      branch: { select: { name: true } },
      department: { select: { name: true } },
    },
  }), getPrincipal()]);
  // Deactivated (or removed) while signed in: out, immediately.
  if (userResult.status === 'rejected') throw userResult.reason;
  const user = userResult.value;
  if (!user?.isActive) redirect('/signed-out?reason=inactive');
  // (A switched-off person never reaches this: their permissions are not loaded.)
  if (principalResult.status === 'rejected') throw principalResult.reason;
  const principal = principalResult.value;

  // Organisation-wide roles: the branch bar (all branches, or one).
  // One workshop (EDITION.multiBranch off): no branch switcher.
  const lens = EDITION.multiBranch ? await getBranchLensOptions().catch(() => null) : null;
  // The kind of branch in view: the menu offers only the areas that branch has (a plant has no Inventory; a workshop has no line).
  const view = await getBranchView().catch(() => ({}));

  // The role a person is shown with, and where: "Front Desk · Ota Workshop", "Technician · Mechanical".
  const roleSlugs = (user.roles ?? []).map((r: { role: { slug: string } }) => r.role.slug);
  const isMaster = (user.roles ?? []).some((r: { role: { isSuperAdmin: boolean } }) => r.role.isSuperAdmin);
  const roleLabel = primaryRoleLabel(roleSlugs, isMaster) ?? user.roles[0]?.role.name ?? 'No role assigned';
  // One workshop: the department only, never the branch's name.
  const where = isMaster || isOwnerRole(roleSlugs) ? null : user.department?.name ?? (EDITION.multiBranch ? user.branch?.name : null) ?? null;
  const roleName = where ? `${roleLabel} · ${where}` : roleLabel;

  // The menu folded to icons (desktop), remembered on this browser — read here so it never flickers.
  const collapsed = (await cookies()).get('ejo-sidebar')?.value === 'collapsed';

  return (
    <NotificationProvider userId={session.user.id}>
      <AppShell
        items={navigationFor(principal, view)}
        organisationName={user.organisation?.name ?? portalConfig.companyName}
        userName={user?.fullName ?? 'Unknown user'}
        roleName={roleName}
        initialCollapsed={collapsed}
        // The branch bar only where there is a choice: a single workshop needs no "All branches".
        lensBar={EDITION.multiBranch && lens && lens.branches.length > 1 ? <BranchLensBar options={lens} /> : null}
      >
        {children}
      </AppShell>
      {/* Enyo: shows itself only when the status route says it is ready (administrators see a quiet "not switched on yet"). */}
      <EnyoPanel
        userId={session.user.id}
        userName={user?.fullName ?? ''}
        roleName={roleName}
        canManage={decide(principal, 'enyo.manage').allowed}
      />
      <OfflineNotice />
      <Suspense fallback={null}><NavProgress /></Suspense>
      <SelectSearch />
    </NotificationProvider>
  );
}
