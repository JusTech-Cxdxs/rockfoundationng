import { test, expect, type Page } from '@playwright/test';
import { PORTAL_CUSTOMER } from './people';
import { as, open, uniq } from './helpers';
import { WEB, customerSignedIn, portal, websiteUp } from './customer';
import { freshVehicle } from './db';
import {
  addLine, jobCardReadyForEstimate, jobNumber, managerApprovesEstimate, notifyCustomer, openJobCard, submitEstimate, supervisorApprovesEstimate,
} from './workflows';
import { FINANCE_ON, FINANCE_OFF } from './edition';

/**
 * The customer portal on a small phone (360 × 780, a Redmi 13C): the header
 * carries the whole brand, the estimate on a Job Card reads cleanly (no line
 * sits on top of another), the profile form saves, and no page scrolls
 * sideways.
 */
test.use({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });

test.beforeAll(async ({ request }) => {
  const up = await websiteUp(request);
  if (process.env.CI) expect(up, `the website (customer portal) must be running at ${WEB}`).toBe(true);
  else test.skip(!up, `the website is not running at ${WEB}`);
});

async function noSidewaysScroll(page: Page, what: string) {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.scrollingElement!.scrollWidth, inner: window.innerWidth }));
  expect(scroll, `${what}: the page scrolls sideways (${scroll} > ${inner})`).toBeLessThanOrEqual(inner + 1);
}

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;

test('phone: the header shows the full brand, and the main pages fit the screen', async ({ page }) => {
  await customerSignedIn(page, PORTAL_CUSTOMER);

  await test.step('brand: the workshop\'s full logo, on screen and not cut off', async () => {
    const mark = page.getByTestId('portal-wordmark');
    await expect(mark).toBeVisible();
    const box = (await mark.boundingBox())!;
    expect(box.x, 'the logo starts on screen').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'the logo ends on screen').toBeLessThanOrEqual(360);
    // The logo exactly as published (public/brand/logo.png), loaded and drawn in full.
    const logo = mark.locator('img[src="/brand/logo.png"]').filter({ visible: true });
    await expect(logo).toHaveCount(1);
    const drawn = await logo.evaluate((img: HTMLImageElement) => ({ loaded: img.complete && img.naturalWidth > 0, w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, nw: img.naturalWidth, nh: img.naturalHeight }));
    expect(drawn.loaded, 'the logo file loads').toBe(true);
    expect(Math.abs(drawn.w / drawn.h - drawn.nw / drawn.nh), 'the logo keeps its shape (never squashed)').toBeLessThan(0.05);
  });

  for (const path of ['/dashboard', '/dashboard/vehicles', '/dashboard/services', '/dashboard/payments', '/dashboard/notifications', '/dashboard/profile', '/dashboard/support']) {
    await test.step(path, async () => {
      await open(page, portal(path));
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      await noSidewaysScroll(page, path);
    });
  }
});

test.describe('a Job Card estimate on a phone', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!FINANCE_ON, FINANCE_OFF);
  const S = { url: '', id: '', number: '' };

  test('staff send an estimate with a long line', async ({ page }) => {
    // Staff pages are desktop pages; this part only prepares the data.
    await page.setViewportSize({ width: 1366, height: 860 });
    const { plate } = await freshVehicle('MOB', { customerEmail: PORTAL_CUSTOMER.email, make: 'Toyota', model: 'Land Cruiser Prado' });
    S.url = await jobCardReadyForEstimate(page, { plate, customer: PORTAL_CUSTOMER.name, complaint: 'Phone check: air-conditioning not cooling' });
    S.id = S.url.split('/').pop()!;
    await as(page, 'workshop-supervisor');
    await open(page, S.url);
    S.number = await jobNumber(page);
    await addLine(page, { type: 'LABOUR', description: `Air-conditioning diagnosis, regas, leak test and cabin filter replacement ${uniq()}`, price: 125000 });
    await addLine(page, { type: 'SUNDRY', description: 'Sundry', price: 7000 });
    await submitEstimate(page);
    await supervisorApprovesEstimate(page);
    await as(page, 'owner');
    await open(page, S.url);
    await managerApprovesEstimate(page);
    await as(page, 'front-desk');
    await open(page, S.url);
    await notifyCustomer(page);
  });

  test('the customer reads it at 360 px: lines, amounts and the total never overlap', async ({ page }) => {
    test.skip(!S.id, 'needs the Job Card from the previous step');
    await customerSignedIn(page, PORTAL_CUSTOMER);
    await open(page, portal(`/dashboard/services/jc/${S.id}`));
    const estimate = page.getByTestId('customer-estimate');
    await estimate.scrollIntoViewIfNeeded();
    await expect(estimate).toBeVisible();
    await expect(estimate).toContainText('Total estimate');
    await noSidewaysScroll(page, 'Job Card detail');

    const lines = estimate.getByTestId('estimate-line');
    expect(await lines.count()).toBeGreaterThanOrEqual(2);
    const est = (await estimate.boundingBox())!;
    for (let i = 0; i < await lines.count(); i++) {
      // Within one line: its visible pieces (description, kind, quantity, amount) never sit on each other.
      const parts = await lines.nth(i).evaluate((li) =>
        [...li.querySelectorAll('p, span')]
          .filter((el) => el.children.length === 0 && el.textContent?.trim() && (el as HTMLElement).offsetParent !== null)
          .map((el) => { const r = el.getBoundingClientRect(); return { text: el.textContent!.trim(), x: r.x, y: r.y, width: r.width, height: r.height }; }),
      );
      for (let a = 0; a < parts.length; a++) {
        const pa = parts[a]!;
        expect(pa.x + pa.width, `"${pa.text}" runs off the estimate`).toBeLessThanOrEqual(est.x + est.width + 1);
        for (let b = a + 1; b < parts.length; b++) {
          const pb = parts[b]!;
          expect(overlaps(pa, pb), `"${pa.text}" overlaps "${pb.text}"`).toBe(false);
        }
      }
      // Consecutive lines are stacked, not drawn over each other.
      if (i > 0) {
        const prev = (await lines.nth(i - 1).boundingBox())!;
        const cur = (await lines.nth(i).boundingBox())!;
        expect(cur.y, `estimate line ${i + 1} starts before line ${i} ends`).toBeGreaterThanOrEqual(prev.y + prev.height - 1);
      }
    }
  });
});

test('phone: a Job Card in progress names every step, and the badge is the current step', async ({ page }) => {
  test.skip(FINANCE_ON, 'The finance-on steps are checked with the estimate (customer-portal.spec.ts)');
  test.setTimeout(180_000);
  // Staff pages are desktop pages; this part only prepares the data.
  await page.setViewportSize({ width: 1366, height: 860 });
  const { plate } = await freshVehicle('STP', { customerEmail: PORTAL_CUSTOMER.email, make: 'Toyota', model: 'Corolla' });
  await as(page, 'front-desk');
  const id = (await openJobCard(page, { plate, customer: PORTAL_CUSTOMER.name, complaint: `Phone stepper check ${uniq()}` })).split('/').pop()!;

  await page.context().clearCookies();
  await page.setViewportSize({ width: 375, height: 812 });
  await customerSignedIn(page, PORTAL_CUSTOMER);
  await open(page, portal(`/dashboard/services/jc/${id}`));
  const stepper = page.getByTestId('progress-stepper').first();
  await expect(stepper).toBeVisible();
  // The one list of steps, each with its name on screen (not bare circles).
  const STEPS = ['Checked in', 'Inspection', 'Work in progress', 'Ready for collection', 'Collected'];
  await expect(stepper.getByRole('listitem')).toHaveCount(STEPS.length);
  for (const [i, step] of STEPS.entries()) await expect(stepper.getByRole('listitem').nth(i)).toContainText(step);
  for (const step of STEPS) await expect(stepper.getByText(step, { exact: true })).toBeVisible();
  // Just checked in: Inspection is the current step, and the status badge says the same.
  await expect(stepper.locator('[aria-current="step"]')).toContainText('Inspection');
  await expect(page.getByTestId('job-status')).toHaveText('Inspection');
  await noSidewaysScroll(page, 'Job Card on a phone');
  // The timeline uses the same names: nothing else (no "Work started", "Signed off").
  const main = (await page.locator('main').textContent()) ?? '';
  expect(main).not.toMatch(/Work started|Work completed|Signed off|Quality check|Ready to collect\b/);
});

test('phone: the profile form saves', async ({ page }) => {
  const digits = String(Date.now()).slice(-7);
  const phone = `0803 ${digits.slice(0, 3)} ${digits.slice(3)}`;
  await customerSignedIn(page, PORTAL_CUSTOMER);
  await open(page, portal('/dashboard/profile'));
  await expect(page.getByRole('heading', { level: 1, name: 'Your details' })).toBeVisible();
  await noSidewaysScroll(page, 'profile');

  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Save contact details' }) });
  const field = form.getByLabel('Phone number');
  const fieldBox = (await field.boundingBox())!;
  const formBox = (await form.boundingBox())!;
  expect(fieldBox.width, 'the phone field uses the width of the form').toBeGreaterThanOrEqual(formBox.width * 0.9);
  const save = form.getByRole('button', { name: 'Save contact details' });
  expect((await save.boundingBox())!.height, 'the save button is easy to tap').toBeGreaterThanOrEqual(44);

  await field.fill(phone);
  await expect(field).toHaveValue(phone);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Your contact details are saved.' })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Phone number')).toHaveValue(phone);
});

/** The customer site has the same crash guard: Next's blank "Application error" screen becomes "Page not found" with "Go back". */
test('customer portal: the blank "Application error" screen never shows; "Go back" returns to the page before', async ({ page }) => {
  await customerSignedIn(page, PORTAL_CUSTOMER);
  const first = page.url();
  await page.goto(portal('/dashboard/profile'));
  await page.evaluate(() => {
    document.documentElement.id = '__next_error__';
    document.body.innerHTML = '<div><div><h2>Application error: a client-side exception has occurred while loading localhost (see the browser console for more information).</h2></div></div>';
  });
  const screen = page.getByTestId('crash-guard');
  await expect(screen.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByText('Application error')).toHaveCount(0);
  await screen.getByRole('button', { name: 'Go back' }).click();
  await page.waitForURL(first);
  await expect(page.getByTestId('crash-guard')).toHaveCount(0);
});

/**
 * The customer site's Enyo button never sits on a link, button or field. At
 * each resting point it is either clear, or really tucked to a thin tab at the
 * right edge (its measured position, not only the data-tucked mark: an
 * entrance animation once held it in place while marked tucked).
 */
test('phone: the Enyo button never covers something to tap, and tucks for real', async ({ page }) => {
  test.setTimeout(120_000);
  await customerSignedIn(page, PORTAL_CUSTOMER);
  const button = page.getByTestId('enyo-chat-button');
  const clearOrTucked = async (where: string) => {
    await page.waitForTimeout(400);
    const verdict = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="enyo-chat-button"]');
      if (!el) return 'gone';
      const r = el.getBoundingClientRect();
      if (el.dataset.tucked === 'true') return r.left >= window.innerWidth - 16 ? 'tucked' : `marked tucked but ${Math.round(window.innerWidth - r.left)}px still show`;
      const tappable = 'a[href],button,input,select,textarea,summary,label,[role="button"],[role="link"]';
      for (const [x, y] of [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 4, r.top + 4], [r.right - 4, r.bottom - 4]] as const) {
        for (const hit of document.elementsFromPoint(x, y)) {
          if (el.contains(hit)) continue;
          const t = hit.closest(tappable);
          if (t) return `covers ${t.tagName.toLowerCase()} “${(t.textContent ?? '').trim().slice(0, 40)}”`;
        }
      }
      return 'clear';
    });
    expect(['clear', 'tucked', 'gone'], `${where}: ${verdict}`).toContain(verdict);
  };
  for (const path of ['/dashboard', '/dashboard/services', '/dashboard/support', '/dashboard/profile']) {
    await open(page, portal(path));
    await clearOrTucked(`${path} (top)`);
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, 250);
      await clearOrTucked(`${path} (scrolled ${(i + 1) * 250}px)`);
    }
  }
  if (await button.count()) {
    // Typing: tucked for real while the keyboard is up; the tab still opens Enyo.
    await page.getByLabel('Phone number').focus();
    await expect(button).toHaveAttribute('data-tucked', 'true');
    await expect.poll(async () => (await button.boundingBox())!.x).toBeGreaterThanOrEqual(360 - 16);
    await button.click({ position: { x: 4, y: 28 } });
    await expect(page.getByTestId('enyo-chat')).toBeVisible();
  }
});
