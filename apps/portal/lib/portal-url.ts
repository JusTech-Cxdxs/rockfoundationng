/**
 * Public addresses of the two sites, for links in emails, printouts and
 * notifications. Every address comes from the environment, so a new
 * deployment (or a custom domain) never needs a code change.
 *
 *   NEXT_PUBLIC_PORTAL_URL   this staff portal (falls back to BETTER_AUTH_URL)
 *   NEXT_PUBLIC_WEBSITE_URL  the public website and customer portal
 *   BETTER_AUTH_TRUSTED_ORIGINS  extra addresses people may sign in from
 *                            (comma-separated), e.g. the vercel.app address
 *                            while staff move to portal.rockfoundationng.com
 *
 * In development a missing value falls back to the local dev port. In
 * production a missing value is a configuration error: it is logged once and
 * the link is left relative, so a message never points at another site.
 * next.config.ts also stops a Vercel production build when they are missing.
 */

const reported = new Set<string>();

function configError(name: string): void {
  if (reported.has(name)) return;
  reported.add(name);
  // eslint-disable-next-line no-console
  console.error(JSON.stringify({ level: 'error', at: 'config', message: `${name} is not set; links in emails and printouts will be incomplete.` }));
}

function clean(url: string): string {
  return url.trim().replace(/\/api\/auth\/?$/, '').replace(/\/+$/, '');
}

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** The portal's public address (no trailing slash). */
export function portalBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_PORTAL_URL || process.env.BETTER_AUTH_URL;
  if (configured) return clean(configured);
  if (!isProduction()) return 'http://localhost:3001';
  configError('NEXT_PUBLIC_PORTAL_URL');
  return '';
}

/** The public website's address (no trailing slash); the customer portal lives under /customer-portal. */
export function websiteBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WEBSITE_URL;
  if (configured) return clean(configured);
  if (!isProduction()) return 'http://localhost:3000';
  configError('NEXT_PUBLIC_WEBSITE_URL');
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
 * The addresses allowed to call the staff sign-in endpoints (Better Auth's
 * trustedOrigins): this portal's own (BETTER_AUTH_URL, NEXT_PUBLIC_PORTAL_URL)
 * and each one listed in BETTER_AUTH_TRUSTED_ORIGINS. A custom address such
 * as portal.rockfoundationng.com therefore needs only those settings, and the
 * old vercel.app address keeps working while it is listed there.
 */
export function authTrustedOrigins(env: Record<string, string | undefined> = process.env): string[] {
  return originsOf([env.BETTER_AUTH_URL, env.NEXT_PUBLIC_PORTAL_URL, ...(env.BETTER_AUTH_TRUSTED_ORIGINS ?? '').split(',')]);
}
