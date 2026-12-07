/**
 * A sign-in form drawn twice (the Next.js 15.5 duplicate-form fault) still
 * signs in once: both copies share one lock in their module, taken before
 * anything is sent and released only when the sign-in fails.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(process.cwd(), '..');
for (const [name, file, call] of [
  ['staff sign-in', 'portal/app/(auth)/login/page.tsx', 'authClient.signIn.email('],
  ['customer sign-in', 'website/app/customer-portal/page.tsx', 'customerAuthClient.signIn.email('],
] as const) {
  test(`${name}: one lock for every copy of the form, taken before the request`, () => {
    const src = readFileSync(join(root, file), 'utf8');
    assert.match(src, /^let signInLock: \{ since: number \} \| null = null;$/m, 'module level, so both copies share it');
    const take = src.indexOf('if (!takeSignInLock()) return;');
    assert.ok(take > 0 && take < src.indexOf(call), 'taken before anything is sent');
    assert.equal(src.split('releaseSignInLock();').length - 1, 2, 'released on a refused sign-in and on a network failure only');
    assert.match(src, /Date\.now\(\) - signInLock\.since < 30_000/, 'never stuck for good');
  });
}

test('the crash guard report never carries the words of the screen it replaces (pages list recent errors)', () => {
  const src = readFileSync(join(process.cwd(), '..', '..', 'packages', 'utils', 'src', 'crash-guard.ts'), 'utf8');
  const report = src.match(/message:'([^']*)'/)?.[1] ?? '';
  assert.ok(report.length > 0);
  assert.doesNotMatch(report, /Application error/);
});
