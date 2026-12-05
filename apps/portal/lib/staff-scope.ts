/**
 * Who the Staff page lists, and so who every staff headcount counts: people
 * not in the Recycle bin, of the organisation, with the platform team shown
 * only to the platform team. The Staff list, the Organisation structure
 * headcounts and the IT figures all build on this, so a headcount always
 * equals the Staff list it opens. Plain values only: no database calls.
 */
export function listedStaffWhere(organisationId: string | null | undefined, viewerIsPlatform: boolean) {
  return {
    deletedAt: null,
    ...(organisationId ? { organisationId } : {}),
    ...(viewerIsPlatform ? {} : { NOT: { roles: { some: { role: { isSuperAdmin: true } } } } }),
  };
}

/** The Staff list's ?show= values and the condition each adds. */
export function staffStatusWhere(show: string | undefined): Record<string, unknown> | null {
  if (show === 'active') return { isActive: true };
  if (show === 'off') return { isActive: false };
  // Active accounts that have never signed in (the IT "Never signed in" figure).
  if (show === 'never') return { isActive: true, lastLoginAt: null };
  return null;
}
