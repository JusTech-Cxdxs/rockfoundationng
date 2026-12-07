/**
 * HR & People and Payroll are shown as "coming soon": in the menu for
 * everyone, each with its own page, and nothing that runs yet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMING_SOON, COMING_SOON_SHOWN, comingSoonModule } from '../lib/coming-soon';
import { EDITION } from '@ejo/utils/edition';
import { EVERYONE } from '../lib/authz/page-areas';
import { PERMISSIONS } from '../lib/authz/catalogue';

const read = (p: string) => readFileSync(join(__dirname, '..', '..', p), 'utf8');

test('HR & People and Payroll are the modules coming soon, each with phases and what it builds on', () => {
  assert.deepEqual(COMING_SOON.map((m) => m.key), ['hr', 'payroll']);
  for (const m of COMING_SOON) {
    assert.ok(m.phases.length >= 2 && m.phases.every((p) => p.items.length > 0), m.key);
    assert.ok(m.buildsOn.length > 0, m.key);
    assert.equal(comingSoonModule(m.key), m.shown ? m : undefined);
  }
  assert.equal(comingSoonModule('assembly-plant'), undefined);
});

test('Payroll (salaries, bank files, the QuickBooks journal) is offered only with money; HR & People always', () => {
  assert.deepEqual(COMING_SOON_SHOWN.map((m) => m.key), EDITION.money ? ['hr', 'payroll'] : ['hr']);
  if (!EDITION.money) {
    const hr = comingSoonModule('hr')!;
    assert.doesNotMatch(`${hr.tagline} ${hr.description}`, /payslip|Payroll/);
    assert.ok(!EVERYONE.includes('/coming-soon/payroll'));
  }
});

test('every signed-in person may open the ones offered; no permission exists for them yet (nothing runs)', () => {
  for (const m of COMING_SOON_SHOWN) assert.ok(EVERYONE.includes(`/coming-soon/${m.key}`), m.key);
  assert.ok(!Object.keys(PERMISSIONS).some((k) => /^(hr|payroll)\./.test(k)));
});

test('the menu lists them under "Coming soon"; the page needs a signed-in person and knows only these modules', () => {
  const sidebar = read('components/Sidebar.tsx');
  assert.match(sidebar, /COMING_SOON_SHOWN\.map/);
  assert.match(sidebar, />Coming soon</);
  const page = read('app/(app)/coming-soon/[module]/page.tsx');
  assert.match(page, /await requireUser\(\);/);
  assert.match(page, /if \(!m\) notFound\(\);/);
});

test('every app shell tells phone browsers it has its own light and dark themes (no forced repainting)', () => {
  for (const p of ['../portal/app/layout.tsx', '../website/app/layout.tsx', '../website/app/customer-portal/layout.tsx']) {
    const src = readFileSync(join(__dirname, '..', '..', p), 'utf8');
    assert.match(src, /export const viewport: Viewport = \{[\s\S]{0,400}colorScheme: 'light dark'/, p);
  }
});
