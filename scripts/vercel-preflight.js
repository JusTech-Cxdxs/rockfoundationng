#!/usr/bin/env node
/**
 * The first step of a Vercel build (npm run vercel:portal / vercel:website):
 * checks the project's settings and prints, in plain words, which are set,
 * missing or wrong — never a value. A production build with a problem stops
 * here, with the reason as the last lines of the log; the live site keeps
 * running on the previous version. Preview builds only warn.
 *
 *   node scripts/vercel-preflight.js portal|website
 */
const target = process.argv[2] === 'website' ? 'website' : 'portal';
const production = process.env.VERCEL_ENV === 'production';

const REQUIRED = {
  portal: ['DATABASE_URL', 'DIRECT_URL', 'BETTER_AUTH_SECRET', 'BETTER_AUTH_URL', 'NEXT_PUBLIC_PORTAL_URL', 'NEXT_PUBLIC_WEBSITE_URL', 'NEXT_PUBLIC_ORGANISATION_NAME', 'CRON_SECRET'],
  website: ['DATABASE_URL', 'DIRECT_URL', 'BETTER_AUTH_SECRET', 'NEXT_PUBLIC_PORTAL_URL', 'NEXT_PUBLIC_WEBSITE_URL', 'NEXT_PUBLIC_ORGANISATION_NAME'],
}[target];
const OPTIONAL = {
  portal: ['MASTER_ADMIN_EMAIL', 'MASTER_ADMIN_PASSWORD', 'PLATFORM_OWNER_EMAIL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'ENYO_LLM_API_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'MAILBOX_ENCRYPTION_KEY'],
  website: ['WEBSITE_ORGANISATION_SLUG', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'ENYO_LLM_API_KEY'],
}[target];

const val = (k) => (process.env[k] ?? '').trim();
const problems = [];
const warnings = [];

/** What is wrong with one value, or null. Never echoes the value. */
function check(name, v) {
  if (!v) return 'missing';
  if (/PASTE_|\[YOUR-PASSWORD\]|your-project|change-me|replace-with/i.test(v)) return 'still holds a placeholder: paste the real value';
  if (name === 'DATABASE_URL' || name === 'DIRECT_URL') {
    let u;
    try { u = new URL(v); } catch { return 'is not a connection string (it should start with postgresql://)'; }
    if (!/^postgres(ql)?:$/.test(u.protocol)) return 'should start with postgresql://';
    if (!u.password) return 'has no database password in it';
    if (name === 'DATABASE_URL' && u.port === '6543' && !/pgbouncer=true/.test(u.search)) return 'uses the transaction pooler (port 6543): add ?pgbouncer=true at the end';
    if (name === 'DIRECT_URL' && u.port === '6543') return 'uses the transaction pooler (port 6543): use the Session pooler string (port 5432) instead';
    if (name === 'DIRECT_URL' && /^db\..*\.supabase\.co$/.test(u.hostname)) warnings.push('DIRECT_URL uses Supabase\'s direct address (db.….supabase.co), which only works over IPv6; if the database step cannot reach it, use the "Session pooler" connection string (…pooler.supabase.com, port 5432).');
  }
  if ((/_URL$/.test(name) && name.startsWith('NEXT_PUBLIC_')) || name === 'BETTER_AUTH_URL') {
    if (name !== 'NEXT_PUBLIC_SUPABASE_URL' && !/^https:\/\/[^/\s]+$/.test(v)) return 'should be the address only, like https://rockfoundationng-staff.vercel.app (https, no slash at the end)';
  }
  if (name === 'BETTER_AUTH_SECRET' && v.length < 32) return 'is too short (use the generated secret, 64 characters)';
  if (name === 'CRON_SECRET' && v.length < 32) return 'is too short (use the generated secret)';
  return null;
}

console.log(`[preflight] Checking the ${target === 'portal' ? 'staff portal' : 'customer portal'} settings (${process.env.VERCEL_ENV || 'local'}); values are never shown.`);
for (const k of REQUIRED) {
  const why = check(k, val(k));
  if (why) problems.push(`${k} ${why}`);
  console.log(`[preflight]   ${why ? '✗' : '✓'} ${k}${why ? ` — ${why}` : ''}`);
}
for (const k of OPTIONAL) {
  const v = val(k);
  const why = v ? check(k, v) : null;
  if (why) problems.push(`${k} ${why}`);
  console.log(`[preflight]   ${why ? '✗' : v ? '✓' : '·'} ${k}${why ? ` — ${why}` : v ? '' : ' (optional, not set)'}`);
}
if (target === 'portal' && val('BETTER_AUTH_URL') && val('NEXT_PUBLIC_PORTAL_URL') && val('BETTER_AUTH_URL') !== val('NEXT_PUBLIC_PORTAL_URL')) {
  problems.push('BETTER_AUTH_URL and NEXT_PUBLIC_PORTAL_URL must be the same address (the staff portal\'s)');
}
for (const w of warnings) console.log(`[preflight] note: ${w}`);

if (problems.length === 0) {
  console.log('[preflight] All required settings are in place.');
  process.exit(0);
}
const summary = `[preflight] ${problems.length} setting${problems.length === 1 ? '' : 's'} to fix in Vercel → Settings → Environment Variables (${production ? 'Production' : 'this environment'}), then Redeploy:\n${problems.map((p) => `[preflight]   • ${p}`).join('\n')}`;
if (!production) {
  console.log(`${summary}\n[preflight] (A preview build carries on; production stops here.)`);
  process.exit(0);
}
console.error(summary);
process.exit(1);
