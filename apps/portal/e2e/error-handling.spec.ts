import { test, expect } from '@playwright/test';
import { E2E_PASSWORD, OTHER_ORG_ADMIN, who } from './people';
import { as, gotoSettled, signIn } from './helpers';
import { db } from './db';

/**
 * Error references end to end: the number a person quotes is found on Audit
 * Logs → Error log by an administrator of their organisation, with what
 * happened, where, when and to whom; another organisation never sees it; a
 * failure in the browser is stored under the reference its screen shows;
 * and a missing record gets the calm, branded "Page not found".
 *
 * No test-only routes: the stored error is a fixture row written straight to
 * the throwaway test database, exactly as the error handler writes it.
 */

const tenDigits = () => String(1_000_000_000 + Math.floor(Math.random() * 8_999_999_999));

async function fixtureError(opts: { kind?: string; message?: string; path?: string } = {}) {
  const prisma = db();
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: who('owner').email }, select: { organisationId: true } });
  const frontDesk = await prisma.user.findUniqueOrThrow({ where: { email: who('front-desk').email }, select: { id: true } });
  const ref = tenDigits();
  await prisma.errorEvent.create({
    data: {
      ref, app: 'portal', organisationId: admin.organisationId, userId: frontDesk.id, method: 'GET',
      path: opts.path ?? '/workshop/job-cards/e2e-missing', route: '/workshop/job-cards/[id]', kind: opts.kind ?? 'render',
      name: 'TypeError', message: opts.message ?? "Cannot read properties of undefined (reading 'vehicle')", stack: 'TypeError: e2e fixture\n    at Page (page.js:1:1)',
    },
  });
  return ref;
}

test.describe('Error log', () => {
  test('an administrator finds a quoted reference: what, where, when, who, and what to do', async ({ page }) => {
    const ref = await fixtureError();
    await as(page, 'owner');
    await gotoSettled(page, '/audit-logs');
    await page.getByRole('link', { name: 'Error log' }).click();
    await page.waitForURL(/\/audit-logs\/errors/);
    await expect(page.getByRole('heading', { level: 1, name: 'Error log' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Reference' }).fill(`Reference: ${ref}`);
    await page.getByRole('button', { name: 'Search' }).click();
    await page.waitForURL(new RegExp(`ref=`));
    const row = page.locator('li').filter({ has: page.getByTestId('error-ref').filter({ hasText: ref }) });
    await expect(row).toHaveCount(1);
    await expect(row.getByText('Page failed to load').first()).toBeVisible();
    await expect(row.getByText('/workshop/job-cards/e2e-missing').first()).toBeVisible();
    await expect(row.getByRole('link', { name: who('front-desk').name })).toBeVisible();
    await expect(row.getByText('What to do')).toBeVisible();
    await expect(row.getByRole('button', { name: `Copy reference ${ref}` })).toBeVisible();
    await expect(row.getByText('(Lagos time)')).toBeVisible();
  });

  test('another organisation cannot see it, and a role without the audit trail is refused', async ({ page }) => {
    const ref = await fixtureError();
    await signIn(page, OTHER_ORG_ADMIN.email, E2E_PASSWORD);
    await gotoSettled(page, `/audit-logs/errors?ref=${ref}`);
    await expect(page.getByRole('status').filter({ hasText: `No error with reference ${ref}` })).toBeVisible();
    await expect(page.getByTestId('error-ref')).toHaveCount(0);

    await as(page, 'technician');
    await gotoSettled(page, '/audit-logs/errors');
    await expect(page).toHaveURL(/access-denied/);
  });

  test('a failure in the browser is stored under the reference its screen shows', async ({ page }) => {
    await as(page, 'owner');
    await gotoSettled(page, '/dashboard');
    const ref = tenDigits();
    // What ErrorScreen sends when a page fails in the browser with no server digest.
    const status = await page.evaluate(async (r) => (await fetch('/api/error-report', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: r, name: 'TypeError', message: 'Failed to fetch', path: '/workshop' }),
    })).status, ref);
    expect(status).toBe(204);
    await expect.poll(async () => db().errorEvent.count({ where: { ref } }), { timeout: 15_000 }).toBe(1);
    await gotoSettled(page, `/audit-logs/errors?ref=${ref}`);
    const row = page.locator('li').filter({ has: page.getByTestId('error-ref').filter({ hasText: ref }) });
    await expect(row.getByText('Connection').first()).toBeVisible();
    await expect(row.getByRole('link', { name: who('owner').name })).toBeVisible();
  });

  test('a report from another site is ignored', async ({ request }) => {
    const ref = tenDigits();
    const res = await request.post('/api/error-report', { headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, data: { ref, message: 'spam' } });
    expect(res.status()).toBe(204);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await db().errorEvent.count({ where: { ref } })).toBe(0);
  });
});

test('a missing record shows the branded "Page not found", never an error screen', async ({ page }) => {
  await as(page, 'owner');
  await page.goto('/workshop/job-cards/this-job-card-does-not-exist');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to the dashboard' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Something went wrong');
  // A click that lands while the page is still settling can be lost: click again until the dashboard opens.
  await expect(async () => {
    if (!/\/dashboard/.test(page.url())) await page.getByRole('link', { name: 'Back to the dashboard' }).click({ timeout: 5_000 });
    await page.waitForURL(/\/dashboard/, { waitUntil: 'commit', timeout: 10_000 });
  }).toPass({ timeout: 45_000 });
});

/**
 * Next.js's own last-resort screen ("Application error: a client-side
 * exception…") sits above every error screen of ours. When it appears (the
 * React #310 fault while a not-found page opens), the crash guard
 * (packages/utils/src/crash-guard.ts) shows "Page not found" with "Go back"
 * instead, and Go back returns to the page before. Here the fallback is drawn
 * exactly as Next.js draws it.
 */
async function drawNextFallback(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    document.documentElement.id = '__next_error__';
    document.body.innerHTML = '<div><div><h2>Application error: a client-side exception has occurred while loading localhost (see the browser console for more information).</h2></div></div>';
  });
}

test('the blank "Application error" screen never shows: "Page not found" with "Go back" instead (staff portal)', async ({ page }) => {
  await as(page, 'front-desk');
  await gotoSettled(page, '/dashboard');
  await gotoSettled(page, '/workshop/job-cards');
  const reports: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/error-report') && r.method() === 'POST') reports.push(r.postData() ?? ''); });
  await drawNextFallback(page);
  const screen = page.getByTestId('crash-guard');
  await expect(screen.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByText('Application error')).toHaveCount(0);
  await expect.poll(() => reports.length).toBeGreaterThan(0);
  expect(reports[0]).toContain('RouterFallback');
  await screen.getByRole('button', { name: 'Go back' }).click();
  await page.waitForURL(/\/dashboard$/);
  await expect(page.getByTestId('crash-guard')).toHaveCount(0);
  await expect(page.locator('main').first()).toBeVisible();
});

test('a working page is never touched by the guard', async ({ page }) => {
  await as(page, 'front-desk');
  await gotoSettled(page, '/dashboard');
  // Our own error screens and ordinary pages carry no __next_error__ marker: nothing is replaced.
  await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<p id="probe">Application error is just words here</p>'); });
  await page.waitForTimeout(300);
  await expect(page.locator('#probe')).toBeVisible();
  await expect(page.getByTestId('crash-guard')).toHaveCount(0);
});
