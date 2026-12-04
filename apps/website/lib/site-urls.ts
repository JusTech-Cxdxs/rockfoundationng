/**
 * Public addresses of the two sites, from the environment only:
 *
 *   NEXT_PUBLIC_WEBSITE_URL  this website and its customer portal
 *   NEXT_PUBLIC_PORTAL_URL   the staff portal (the "Employee login" link)
 *   BETTER_AUTH_TRUSTED_ORIGINS  extra addresses customers may sign in from
 *                            (comma-separated), e.g. the vercel.app address
 *                            while customers move to my.rockfoundationng.com
 *
 * In development a missing value falls back to the local dev port. In
 * production a missing value is a configuration error: it is logged once and
 * the link is left relative, so nothing ever points at another site.
 * next.config.ts also stops a Vercel production build when they are missing.
 */

const reported = new Set<string>();

function configError(name: string): void {
  if (reported.has(name)) return;
  reported.add(name);
  // eslint-disable-next-line no-console
  console.error(JSON.stringify({ level: 'error', at: 'config', message: `${name} is not set; links will be incomplete.` }));
}

function clean(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** This website's public address (no trailing slash). */
export function websiteBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WEBSITE_URL;
  if (configured) return clean(configured);
  if (!isProduction()) return 'http://localhost:3000';
  configError('NEXT_PUBLIC_WEBSITE_URL');
  return '';
}

/** The staff portal's public address (no trailing slash), or '' when not configured in production. */
export function portalBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_PORTAL_URL;
  if (configured) return clean(configured);
  if (!isProduction()) return 'http://localhost:3001';
  configError('NEXT_PUBLIC_PORTAL_URL');
  return '';
}

/**
 * Origins only (https://host[:port]) from a list of addresses: spaces, paths
 * and trailing slashes are tidied away, duplicates and anything that is not
 * an http(s) address are left out. A wildcard entry Better Auth understands
 * (https://*.example.com) is kept as written.
 */
export function originsOf(values: readonly (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const raw of values) {
    const v = (raw ?? '').trim().replace(/\/+$/, '');
    if (!v) continue;
    if (v.includes('*')) {
      if (/^https?:\/\/[^/\s]+$/.test(v)) out.add(v);
      continue;
    }
    try {
      const u = new URL(v);
      if (u.protocol === 'https:' || u.protocol === 'http:') out.add(u.origin);
    } catch {
      /* not an address: left out */
    }
  }
  return [...out];
}

/**
 * The addresses allowed to call the customer sign-in endpoints (Better
 * Auth's trustedOrigins): this site's own (NEXT_PUBLIC_WEBSITE_URL) and each
 * one listed in BETTER_AUTH_TRUSTED_ORIGINS. A custom address such as
 * my.rockfoundationng.com therefore needs only those settings.
 */
export function customerAuthTrustedOrigins(env: Record<string, string | undefined> = process.env): string[] {
  return originsOf([env.NEXT_PUBLIC_WEBSITE_URL, ...(env.BETTER_AUTH_TRUSTED_ORIGINS ?? '').split(',')]);
}
