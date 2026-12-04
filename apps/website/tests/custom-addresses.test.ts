/**
 * The customer portal on its own address (my.rockfoundationng.com): sign-in
 * is accepted from NEXT_PUBLIC_WEBSITE_URL and every extra address in
 * BETTER_AUTH_TRUSTED_ORIGINS (the vercel.app address during the move).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerAuthTrustedOrigins } from '../lib/site-urls';

test('the customer portal trusts its own address and the extra ones listed, tidied to origins', () => {
  assert.deepEqual(customerAuthTrustedOrigins({}), []);
  assert.deepEqual(
    customerAuthTrustedOrigins({
      NEXT_PUBLIC_WEBSITE_URL: 'https://my.rockfoundationng.com/',
      BETTER_AUTH_TRUSTED_ORIGINS: 'https://rockfoundationng-customers.vercel.app/, https://my.rockfoundationng.com',
      NEXT_PUBLIC_PORTAL_URL: 'https://portal.rockfoundationng.com',
    }),
    ['https://my.rockfoundationng.com', 'https://rockfoundationng-customers.vercel.app'],
  );
});
