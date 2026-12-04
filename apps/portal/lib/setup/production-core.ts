/**
 * The production set-up (scripts/setup-production.ts), the parts that decide
 * without a database: what the environment must hold, when the script must
 * refuse, and the shape of the one-time set-password link. Pure: no
 * database, no Next.js, no '@/…' imports, so the script (run by tsx) and the
 * unit tests (tests/setup-production.test.ts) share it.
 *
 * The set-up makes ONE real organisation (Rock Foundation Automobile), its
 * business unit, ONE branch and ONE Owner account on a new, empty database.
 * Never a demo record, never a password: the Owner chooses their own from a
 * one-time link.
 *
 * Optionally (SETUP_PLATFORM_EMAIL and SETUP_PLATFORM_NAME) also ONE platform
 * support account for the platform team (JusTech), with its own one-time
 * link. The workshop sees it as "Platform support": it is left out of the
 * Staff list and Enyo's staff directory, and its entries in the histories
 * read "Platform support". It is not the old MASTER_ADMIN_* build seed, which
 * stays off for the trial.
 */

/** The real organisation (the same slug as lib/demo/organisation.ts REAL_ORG_SLUG and the customer portal's WEBSITE_ORGANISATION_SLUG). */
export const SETUP_ORG_SLUG = 'rock-foundation';
export const SETUP_ORG_NAME = 'Rock Foundation Automobile';
export const DEFAULT_BRANCH_NAME = 'Ota Workshop';
export const DEFAULT_BRANCH_CITY = 'Ota';
export const DEFAULT_BRANCH_STATE = 'Ogun State';
/** The same validity as the welcome email's set-password link (lib/staff-onboarding.ts). */
export const SET_PASSWORD_LINK_HOURS = 72;
/** The platform team's role: the same slug the build seed uses, so every "platform team" check finds it. */
export const PLATFORM_ROLE_SLUG = 'master-administrator';
/** The platform role's name in this organisation: how the workshop sees the platform team (lib/authz/catalogue.ts PLATFORM_SUPPORT_LABEL). */
export const PLATFORM_ROLE_NAME = 'Platform support';
export const PLATFORM_ROLE_DESCRIPTION = 'The platform team (JusTech), for support. Holds every permission; shown to the workshop as "Platform support" and left out of the Staff list.';

export type SetupEnv = Record<string, string | undefined>;

export type SetupFlags = {
  /** --allow-existing: run on a database that already has an organisation (only what is missing is added). */
  allowExisting: boolean;
  /** --new-owner-link: only issue a fresh set-password link for the Owner (the organisation must exist). */
  newOwnerLink: boolean;
  /** --new-platform-link: only issue a fresh set-password link for the platform support account. */
  newPlatformLink: boolean;
  /** --env-file <path>: read the variables from this file first. */
  envFile: string | null;
  /** Anything else on the command line (refused, so a typing mistake never runs). */
  unknown: string[];
};

export type SetupPlan = {
  ownerName: string;
  ownerEmail: string;
  branchName: string;
  /** The branch's own short code (SETUP_BRANCH_CODE), or null to let the app derive one from its name. */
  branchCode: string | null;
  branchAddress: string | null;
  branchCity: string;
  branchState: string;
  /** The staff portal's public address, no trailing slash: the set-password link starts here. */
  portalUrl: string;
  /** The platform support account (SETUP_PLATFORM_*), or null when not asked for. */
  platform: { name: string; email: string } | null;
};

/** Reads the command line. */
export function setupFlags(argv: readonly string[]): SetupFlags {
  const flags: SetupFlags = { allowExisting: false, newOwnerLink: false, newPlatformLink: false, envFile: null, unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--allow-existing') flags.allowExisting = true;
    else if (a === '--new-owner-link') flags.newOwnerLink = true;
    else if (a === '--new-platform-link') flags.newPlatformLink = true;
    else if (a === '--env-file' && argv[i + 1] && !argv[i + 1]!.startsWith('--')) flags.envFile = argv[++i]!;
    else if (a.startsWith('--env-file=') && a.length > '--env-file='.length) flags.envFile = a.slice('--env-file='.length);
    else flags.unknown.push(a);
  }
  return flags;
}

const value = (env: SetupEnv, name: string): string => (env[name] ?? '').trim();

/** Settings that only a demo uses: their values that still mean "no demo". */
const DEMO_OFF_VALUES: Record<string, string[]> = { DEMO_LOAD: ['off'], DEMO_DAILY_ACTIVITY: ['off'], DEMO_STRICT: ['0', ''] };

/**
 * The demo settings found in the environment (names only). The set-up is for
 * the real organisation: with any of them set it refuses, so a demo can never
 * be loaded beside the real records by mistake.
 */
export function demoSettingsFound(env: SetupEnv): string[] {
  return Object.keys(env)
    .filter((name) => /^(NEXT_PUBLIC_)?DEMO_/.test(name) || name === 'RESET_DEMO_PASSWORDS')
    .filter((name) => {
      const v = value(env, name);
      if (!v) return false;
      const off = DEMO_OFF_VALUES[name];
      return !(off && off.includes(v.toLowerCase()));
    })
    .sort();
}

/** The staff portal's address: SETUP_PORTAL_URL, else NEXT_PUBLIC_PORTAL_URL, else BETTER_AUTH_URL (as lib/portal-url.ts). */
export function setupPortalUrl(env: SetupEnv): string {
  const raw = value(env, 'SETUP_PORTAL_URL') || value(env, 'NEXT_PUBLIC_PORTAL_URL') || value(env, 'BETTER_AUTH_URL');
  return raw.replace(/\/api\/auth\/?$/, '').replace(/\/+$/, '');
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * Checks the environment. Returns the plan, or every problem at once (in
 * plain words, never a value), so one run lists everything to fix.
 */
export function readSetupEnv(env: SetupEnv, flags: Partial<Pick<SetupFlags, 'newOwnerLink' | 'newPlatformLink'>> = {}): { plan: SetupPlan | null; problems: string[] } {
  const problems: string[] = [];
  const newOwnerLink = Boolean(flags.newOwnerLink);
  const newPlatformLink = Boolean(flags.newPlatformLink);

  if (newOwnerLink && newPlatformLink) problems.push('--new-owner-link and --new-platform-link are separate runs: use one at a time.');
  if (!value(env, 'DATABASE_URL') && !value(env, 'DIRECT_URL')) problems.push('DATABASE_URL (or DIRECT_URL) is not set: the script does not know which database to set up.');

  // A fresh link for the platform account needs nothing about the Owner.
  const ownerName = value(env, 'SETUP_OWNER_NAME').replace(/\s+/g, ' ');
  const ownerEmail = value(env, 'SETUP_OWNER_EMAIL').toLowerCase();
  if (!ownerName && !newOwnerLink && !newPlatformLink) problems.push('SETUP_OWNER_NAME is not set: the Owner\'s full name, as it should appear in the portal.');
  else if (ownerName && (ownerName.length < 2 || ownerName.length > 120)) problems.push('SETUP_OWNER_NAME should be the Owner\'s full name (2 to 120 characters).');
  if (!ownerEmail) { if (!newPlatformLink) problems.push('SETUP_OWNER_EMAIL is not set: the email address the Owner signs in with.'); }
  else if (!EMAIL.test(ownerEmail)) problems.push('SETUP_OWNER_EMAIL is not a valid email address.');
  else if (/@demo\.rockfoundation\.example\.com$/.test(ownerEmail)) problems.push('SETUP_OWNER_EMAIL is a demo address: use the Owner\'s real email address.');

  // No password is ever taken: each person sets their own from a one-time link.
  if (value(env, 'SETUP_OWNER_PASSWORD')) problems.push('SETUP_OWNER_PASSWORD is set: remove it. The script never takes a password; it prints a one-time link with which the Owner chooses their own.');
  if (value(env, 'SETUP_PLATFORM_PASSWORD')) problems.push('SETUP_PLATFORM_PASSWORD is set: remove it. The script never takes a password; it prints a one-time link for the platform support account too.');

  // The platform support account: optional, both settings or neither.
  const platformName = value(env, 'SETUP_PLATFORM_NAME').replace(/\s+/g, ' ');
  const platformEmail = value(env, 'SETUP_PLATFORM_EMAIL').toLowerCase();
  let platform: SetupPlan['platform'] = null;
  if (newPlatformLink && !platformEmail) problems.push('SETUP_PLATFORM_EMAIL is not set: --new-platform-link needs the platform support account\'s email address.');
  else if (platformEmail || platformName) {
    const before = problems.length;
    if (!platformEmail) problems.push('SETUP_PLATFORM_NAME is set but SETUP_PLATFORM_EMAIL is not: set both for the platform support account, or neither.');
    else if (!EMAIL.test(platformEmail)) problems.push('SETUP_PLATFORM_EMAIL is not a valid email address.');
    else if (/@demo\.rockfoundation\.example\.com$/.test(platformEmail)) problems.push('SETUP_PLATFORM_EMAIL is a demo address: use your own email address.');
    else if (platformEmail === ownerEmail) problems.push('SETUP_PLATFORM_EMAIL is the Owner\'s address: the platform support account needs an address of its own.');
    if (!platformName && !newPlatformLink) problems.push('SETUP_PLATFORM_EMAIL is set but SETUP_PLATFORM_NAME is not: set both for the platform support account, or neither.');
    else if (platformName && (platformName.length < 2 || platformName.length > 120)) problems.push('SETUP_PLATFORM_NAME should be a full name (2 to 120 characters).');
    if (problems.length === before) platform = { name: platformName, email: platformEmail };
  }

  const portalUrl = setupPortalUrl(env);
  if (!portalUrl) problems.push('The staff portal\'s address is not set (NEXT_PUBLIC_PORTAL_URL, or SETUP_PORTAL_URL): the set-password link starts with it, for example https://portal.example.com.');
  else {
    let u: URL | null = null;
    try { u = new URL(portalUrl); } catch { /* reported below */ }
    if (!u || !/^https?:$/.test(u.protocol) || u.pathname.replace(/\/+$/, '') !== '') problems.push('The staff portal\'s address should be the address only, like https://portal.example.com (no path, no slash at the end).');
    else if (u.protocol !== 'https:' && !LOCAL_HOST.test(u.hostname)) problems.push('The staff portal\'s address must start with https:// (only a local test address may use http://).');
  }

  const demo = demoSettingsFound(env);
  if (demo.length) problems.push(`Demo settings are set (${demo.join(', ')}): this script sets up the real organisation and never runs beside the demo. Remove them from this environment first.`);

  const branchName = value(env, 'SETUP_BRANCH_NAME').replace(/\s+/g, ' ') || DEFAULT_BRANCH_NAME;
  if (branchName.length < 2 || branchName.length > 80) problems.push('SETUP_BRANCH_NAME should be 2 to 80 characters.');
  const branchCode = value(env, 'SETUP_BRANCH_CODE').toUpperCase() || null;
  if (branchCode && !/^[A-Z0-9][A-Z0-9-]{1,9}$/.test(branchCode)) problems.push('SETUP_BRANCH_CODE should be 2 to 10 letters or digits (for example OTA).');
  const branchAddress = value(env, 'SETUP_BRANCH_ADDRESS').replace(/\s+/g, ' ') || null;
  const branchCity = value(env, 'SETUP_BRANCH_CITY') || DEFAULT_BRANCH_CITY;
  const branchState = value(env, 'SETUP_BRANCH_STATE') || DEFAULT_BRANCH_STATE;

  if (problems.length) return { plan: null, problems };
  return { plan: { ownerName, ownerEmail, branchName, branchCode, branchAddress, branchCity, branchState, portalUrl, platform }, problems };
}

/**
 * The organisation record as the set-up creates it: the business's own
 * published details (the same as packages/database/prisma/seed.ts; all of
 * them can be changed in Business details), the optional roles this edition
 * starts with, and never the demo mark.
 */
export function organisationCreateData(optionalRoles: readonly string[]) {
  const address = '1, Heal The World Avenue, Opp. Gateway Hotel, Ota, Ogun State';
  return {
    name: SETUP_ORG_NAME,
    slug: SETUP_ORG_SLUG,
    legalName: 'Rock Foundation Automobile Investment Ltd',
    rcNumber: 'RC 1772429',
    website: 'https://rockfoundationng.com',
    hqAddress: address,
    poBox: 'P.O. Box 257, Ota, Ogun State',
    hotlines: ['+234 803 304 9194', '+234 802 389 1766'],
    // VAT at 7.5% (Settings → Business details can switch it off or change the rate).
    vatEnabled: true,
    vatRate: 7.5,
    // Service reminders: every 5,000 km or 6 months, whichever comes first.
    primaryServiceIntervalKm: 5000,
    primaryServiceIntervalDays: 180,
    optionalRoles: [...optionalRoles],
    isDemo: false,
    isActive: true,
  };
}

/** The logo's own colours (blue, with the logo red for accents), as the seed sets them. */
export const SETUP_BRANDING = { primaryColor: '#3E4095', secondaryColor: '#3E4095', accentColor: '#EC3237' } as const;

/** What the database already holds, as far as the refusal needs to know. */
export type ExistingState = {
  organisations: { slug: string; name: string; isDemo: boolean }[];
};

/**
 * Whether the set-up may go ahead on this database: null when it may,
 * otherwise the reason (the script prints it and exits non-zero, having
 * changed nothing).
 */
export function existingDataRefusal(state: ExistingState, flags: Pick<SetupFlags, 'allowExisting' | 'newOwnerLink'> & Partial<Pick<SetupFlags, 'newPlatformLink'>>): string | null {
  const orgs = state.organisations;
  const real = orgs.find((o) => o.slug === SETUP_ORG_SLUG);
  if (flags.newOwnerLink) {
    return real ? null : `There is no ${SETUP_ORG_NAME} organisation in this database yet, so there is no Owner to send a link to. Run the set-up without --new-owner-link first.`;
  }
  if (flags.newPlatformLink) {
    return real ? null : `There is no ${SETUP_ORG_NAME} organisation in this database yet, so there is no platform support account to send a link to. Run the set-up without --new-platform-link first.`;
  }
  if (real?.isDemo) return `The organisation "${real.name}" (${real.slug}) is marked as a demo. The real organisation is never a demo; nothing was changed.`;
  if (orgs.some((o) => o.isDemo)) return `This database holds a demo organisation (${orgs.filter((o) => o.isDemo).map((o) => o.name).join(', ')}). Set up the real organisation on a new, empty database; nothing was changed.`;
  if (orgs.length && !flags.allowExisting) {
    const names = orgs.slice(0, 5).map((o) => `"${o.name}"`).join(', ');
    return `This database already has ${orgs.length === 1 ? 'an organisation' : `${orgs.length} organisations`} (${names}${orgs.length > 5 ? ', …' : ''}). The set-up is for a new, empty database, so nothing was changed. To add only what is missing to ${SETUP_ORG_NAME}, run it again with --allow-existing.`;
  }
  if (orgs.length && !real) return `This database has other organisations but not ${SETUP_ORG_NAME}; the set-up never adds a second organisation beside them. Nothing was changed.`;
  return null;
}

/**
 * The set-password link: the same shape the welcome email uses
 * (lib/staff-onboarding.ts issueSetPasswordLink), i.e. Better Auth's
 * /api/auth/reset-password/:token route, which checks the token and opens the
 * portal's own /reset-password page.
 */
export function setPasswordUrl(portalUrl: string, token: string): string {
  return `${portalUrl.replace(/\/+$/, '')}/api/auth/reset-password/${encodeURIComponent(token)}?callbackURL=${encodeURIComponent('/reset-password')}`;
}

/** The identifier Better Auth stores a reset / set-password token under (value: the user's id). */
export function setPasswordIdentifier(token: string): string {
  return `reset-password:${token}`;
}

/** "07/12/2026 09:30" (Lagos time), for the "works until" line. */
export function lagosDateTime(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}
