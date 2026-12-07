import { test, expect } from '@playwright/test';
import { who } from './people';
import { as, countMail, latestMail, uniq, waitOutcome } from './helpers';
import { jcForm } from './workflows';

/**
 * "Message all staff" (or one department) from Broadcasts, by email: only
 * the Owner / GMD and the Administrator may send it. Everyone it is for who
 * has a login is emailed; nobody else is.
 */
test.describe.configure({ mode: 'serial' });

const tag = uniq();

async function send(page: import('@playwright/test').Page, opts: { start: 'Message all staff' | 'department'; title: string; message: string; department?: string }) {
  await page.goto('/notifications/broadcasts');
  if (opts.start === 'Message all staff') await page.getByRole('link', { name: 'Message all staff' }).click();
  else await page.goto('/notifications/broadcasts/new?for=department');
  await expect(page.getByRole('heading', { level: 1, name: opts.start === 'Message all staff' ? 'Message all staff' : 'Message a department', exact: true })).toBeVisible();
  const form = jcForm(page, 'Publish broadcast');
  // An announcement, now, by email: already chosen.
  await expect(form.locator('select[name="sendEmail"]')).toHaveValue('yes');
  await expect(form.locator('select[name="audience"]')).toHaveValue(opts.start === 'Message all staff' ? 'ALL' : 'DEPARTMENT');
  if (opts.department) {
    // While the page is still loading the box can move under the click: tick it again until it stays ticked.
    const box = form.getByRole('checkbox', { name: opts.department, exact: true });
    await expect(async () => {
      await box.check({ timeout: 2_000 });
      await expect(box).toBeChecked({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
  }
  await form.locator('input[name="title"]').fill(opts.title);
  await form.locator('textarea[name="message"]').fill(opts.message);
  await form.locator('select[name="duration"]').selectOption('h4');
  await form.getByRole('button', { name: 'Publish broadcast' }).click();
  await waitOutcome(page, /\/notifications\/broadcasts\/[^/?]+\?status=created/);
}

test('the Administrator messages all staff: everyone with a login is emailed', async ({ page, request }) => {
  await as(page, 'administrator');
  const title = `Staff meeting on Friday ${tag}`;
  await send(page, { start: 'Message all staff', title, message: 'All staff meet in the workshop at 4 pm.' });
  for (const role of ['front-desk', 'technician', 'accounts', 'owner'] as const) {
    const mail = await latestMail(request, who(role).email, new RegExp(tag));
    expect(mail.html, role).toContain('All staff meet in the workshop at 4 pm.');
  }
});

test('the Owner / GMD messages one department: only that department is emailed', async ({ page, request }) => {
  await as(page, 'owner');
  const title = `Mechanical: new torque wrench ${tag}`;
  await send(page, { start: 'department', title, message: 'Use the new torque wrench for wheel nuts.', department: 'Mechanical' });
  const mail = await latestMail(request, who('technician').email, /new torque wrench/);
  expect(mail.html).toContain('Use the new torque wrench for wheel nuts.');
  expect(await countMail(request, who('front-desk').email, /new torque wrench/)).toBe(0);
  expect(await countMail(request, who('accounts').email, /new torque wrench/)).toBe(0);
});

for (const role of ['front-desk', 'accounts', 'technician'] as const) {
  test(`${role} cannot message staff: no button, and the address is refused`, async ({ page }) => {
    await as(page, role);
    await page.goto('/dashboard');
    await expect(page.getByRole('link', { name: 'Message all staff' })).toHaveCount(0);
    for (const url of ['/notifications/broadcasts', '/notifications/broadcasts/new?for=staff', '/notifications/broadcasts/new?for=department']) {
      await page.goto(url);
      await expect(page.getByRole('heading', { name: "You don't have access to this page" }), `${role}: ${url}`).toBeVisible();
    }
  });
}
