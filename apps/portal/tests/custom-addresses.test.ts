/**
 * Custom addresses (docs/SETUP.md, "Custom addresses"): the staff portal on
 * portal.rockfoundationng.com and the customer portal on
 * my.rockfoundationng.com work by settings alone. Sign-in is accepted from the
 * portal's own address and every extra one in BETTER_AUTH_TRUSTED_ORIGINS
 * (the vercel.app address during the move); links follow the settings; no
 * vercel.app address is written into the code that builds links or decides
 * who may sign in.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { authTrustedOrigins, originsOf } from '../lib/portal-url';

test('the staff portal trusts its own address and the extra ones listed, tidied to origins', () => {
  assert.deepEqual(authTrustedOrigins({}), []);
  assert.deepEqual(
    authTrustedOrigins({
      BETTER_AUTH_URL: 'https://portal.rockfoundationng.com',
      NEXT_PUBLIC_PORTAL_URL: 'https://portal.rockfoundationng.com/',
      BETTER_AUTH_TRUSTED_ORIGINS: ' https://rockfoundationng-staff.vercel.app/ , https://portal.rockfoundationng.com/login,,not an address',
    }),
    ['https://portal.rockfoundationng.com', 'https://rockfoundationng-staff.vercel.app'],
  );
  assert.deepEqual(originsOf(['https://*.example.com', 'ftp://files.example.com', 'http://localhost:3001/']), ['https://*.example.com', 'http://localhost:3001']);
});

/** A source file from tests/ (tsx) or from .test-out/tests/ (npm test). */
function source(...parts: string[]): string {
  const file = [join(__dirname, '..', ...parts), join(__dirname, '..', '..', ...parts)].find((f) => existsSync(f));
  assert.ok(file, parts.join('/'));
  return readFileSync(file, 'utf8');
}

test('both sign-ins take their trusted addresses from the settings', () => {
  assert.match(source('lib', 'auth.ts'), /trustedOrigins: authTrustedOrigins\(\)/);
  assert.match(source('..', 'website', 'lib', 'auth-customer.ts'), /trustedOrigins: customerAuthTrustedOrigins\(\)/);
});

test('no vercel.app address in the code that builds links or checks addresses', () => {
  for (const f of [['lib', 'auth.ts'], ['lib', 'portal-url.ts'], ['lib', 'auth-client.ts'], ['middleware.ts'], ['next.config.ts'], ['lib', 'security-headers.ts'], ['..', 'website', 'lib', 'site-urls.ts'], ['..', 'website', 'lib', 'auth-customer.ts'], ['..', 'website', 'middleware.ts'], ['..', 'website', 'next.config.ts']]) {
    const code = source(...f).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/vercel\.app/.test(code), `${f.join('/')} has no vercel.app address outside its comments`);
  }
});
