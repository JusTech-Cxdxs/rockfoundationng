import { test, expect } from '@playwright/test';
import { SUPERMANAGER, who } from './people';
import { as, open, expectNoUrlError, latestMail, uniq, visitHealthy, waitOutcome } from './helpers';
import { jcForm, pickSearchable, reveal } from './workflows';
import { db } from './db';

/**
 * Scheduling (the staff calendar is the Owner / GMD's in this edition): the
 * Owner sets up a meeting room and makes a second manager an aide → the aide
 * books a meeting in the room on its own calendar with a colleague (who is
 * emailed) → books one on the Owner's calendar as the aide → reschedules and
 * cancels. The calendar, rooms, availability, aides and appointments pages
 * all open; Front Desk and a technician are refused.
 */
const AIDE = SUPERMANAGER;
test.describe.configure({ mode: 'serial' });

const tag = uniq();
const lagosDay = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400000).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
const S = { room: `E2E Boardroom ${tag}`, title: `Supplier review ${tag}`, forOwner: `Owner briefing ${tag}`, url: '' };

test('the Owner adds a meeting room and makes a second manager an aide', async ({ page }) => {
  await as(page, 'owner');
  await page.goto('/schedule/rooms');
  await reveal(page, 'Add a room');
  const form = jcForm(page, 'Add room');
  await form.locator('input[name="name"]').fill(S.room);
  await form.locator('input[name="location"]').fill('Admin block, first floor');
  await form.locator('input[name="capacity"]').fill('8');
  await form.getByRole('button', { name: 'Add room' }).click();
  await waitOutcome(page, /status=room_saved/);
  await expect(page.getByText(S.room).first()).toBeVisible();

  const owner = await db().user.findUniqueOrThrow({ where: { email: who('owner').email }, select: { id: true } });
  const desk = await db().user.findUniqueOrThrow({ where: { email: AIDE.email }, select: { id: true } });
  await db().calendarDelegate.deleteMany({ where: { ownerId: owner.id, delegateId: desk.id } });
  await page.goto('/schedule/aides');
  await reveal(page, 'Add an aide');
  const aide = jcForm(page, 'Add aide');
  const official = aide.locator('select[name="ownerId"]');
  if (await official.count()) await official.selectOption(owner.id);
  await pickSearchable(aide, page, 'Supervisor Owner', new RegExp(AIDE.name), 'Search staff by name…');
  await aide.getByRole('button', { name: 'Add aide' }).click();
  await waitOutcome(page, /status=aide_added/);
});

test('the aide books the room with a colleague, who is emailed', async ({ page, request }) => {
  // An earlier run on the same database that stopped before cancelling left its meeting at the same hour.
  await db().staffAppointment.updateMany({ where: { title: { startsWith: 'Supplier review ' }, status: 'SCHEDULED', createdBy: { email: AIDE.email } }, data: { status: 'CANCELLED' } });
  await as(page, AIDE);
  await page.goto('/schedule/new');
  const form = jcForm(page, 'Book appointment');
  const ownerSelect = form.locator('select[name="ownerId"]');
  if (await ownerSelect.count()) {
    const mine = await ownerSelect.locator('option', { hasText: '(mine)' }).first().getAttribute('value');
    await ownerSelect.selectOption(mine!);
  }
  await form.locator('input[name="title"]').fill(S.title);
  await form.locator('textarea[name="agenda"]').fill('Prices for the new year');
  await form.locator('input[name="date"]').fill(lagosDay(2));
  await form.locator('input[name="time"]').fill('10:00');
  await form.locator('select[name="duration"]').selectOption('60');
  await form.locator('select[name="where"]').selectOption('ROOM');
  const room = await form.locator('select[name="roomId"] option', { hasText: S.room }).first().getAttribute('value');
  await form.locator('select[name="roomId"]').selectOption(room!);
  // A click before the form has finished loading does nothing: press again until the colleague's search box is there.
  await expect(async () => {
    if (!(await form.getByPlaceholder('Search staff by name…').count())) await form.getByRole('button', { name: '+ Add a colleague' }).click();
    await expect(form.getByPlaceholder('Search staff by name…')).toHaveCount(1, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await pickSearchable(form, page, 'Accounts', new RegExp(who('accounts').name), 'Search staff by name…');
  await form.locator('#appointment-form-about').selectOption('no');
  await form.getByRole('button', { name: 'Book appointment' }).click();
  await waitOutcome(page, /\/schedule\/[^/?]+\?status=created/);
  S.url = new URL(page.url()).pathname;
  await expect(page.getByRole('heading', { name: S.title, level: 1 })).toBeVisible();
  await expect(page.locator('main')).toContainText(S.room);
  await expect(page.locator('main')).toContainText(who('accounts').name);
  await expect(page.locator('main')).toContainText(/MTG-\d{4}-\d{6}/);
  const mail = await latestMail(request, who('accounts').email, new RegExp(tag));
  expect(mail.html).toContain(S.title);
});

test('the same room at the same time is refused with a plain message', async ({ page }) => {
  await as(page, 'owner');
  await page.goto('/schedule/new');
  const form = jcForm(page, 'Book appointment');
  const ownerSelect = form.locator('select[name="ownerId"]');
  if (await ownerSelect.count()) {
    const mine = await ownerSelect.locator('option', { hasText: '(mine)' }).first().getAttribute('value');
    await ownerSelect.selectOption(mine!);
  }
  await form.locator('input[name="title"]').fill(`Clash ${tag}`);
  await form.locator('input[name="date"]').fill(lagosDay(2));
  await form.locator('input[name="time"]').fill('10:30');
  await form.locator('select[name="duration"]').selectOption('30');
  await form.locator('select[name="where"]').selectOption('ROOM');
  const room = await form.locator('select[name="roomId"] option', { hasText: S.room }).first().getAttribute('value');
  await form.locator('select[name="roomId"]').selectOption(room!);
  await form.locator('#appointment-form-about').selectOption('no');
  await form.getByRole('button', { name: 'Book appointment' }).click();
  await page.waitForURL(/\/schedule\/new\?error=/);
  await expect(page.locator('main')).toContainText(/is already booked/);
});

test('as the Owner\'s aide, the second manager books on the Owner\'s calendar', async ({ page }) => {
  await as(page, AIDE);
  await page.goto('/schedule/new');
  const form = jcForm(page, 'Book appointment');
  const owner = await db().user.findUniqueOrThrow({ where: { email: who('owner').email }, select: { id: true } });
  await form.locator('select[name="ownerId"]').selectOption(owner.id);
  await form.locator('input[name="title"]').fill(S.forOwner);
  await form.locator('input[name="date"]').fill(lagosDay(3));
  await form.locator('input[name="time"]').fill('15:00');
  await form.locator('select[name="duration"]').selectOption('30');
  await form.locator('select[name="where"]').selectOption('OFFICE');
  await form.locator('#appointment-form-about').selectOption('no');
  await form.getByRole('button', { name: 'Book appointment' }).click();
  await waitOutcome(page, /status=created/);
  await expect(page.locator('main')).toContainText(who('owner').name);
});

test('the meeting is rescheduled, then cancelled', async ({ page }) => {
  await as(page, AIDE);
  await open(page, S.url);
  await page.getByRole('link', { name: 'Change', exact: true }).first().click();
  await page.waitForURL(/\/edit/);
  const form = jcForm(page, 'Save changes');
  await form.locator('input[name="time"]').fill('14:30');
  await form.getByRole('button', { name: 'Save changes' }).click();
  await waitOutcome(page, /status=changed/);
  await expect(page.locator('main')).toContainText(/2:30|14:30/);

  const cancel = jcForm(page, 'Cancel appointment');
  await cancel.locator('input[name="reason"]').fill('Supplier postponed');
  await cancel.getByRole('button', { name: 'Cancel appointment' }).click();
  await waitOutcome(page, /status=cancel/);
  await expect(page.getByText('Appointment cancelled. Everyone involved has been emailed.')).toBeVisible();
  expectNoUrlError(page);
});

test('calendar, rooms, availability, aides and appointments open; Front Desk and a technician are refused', async ({ page }) => {
  await as(page, 'owner');
  for (const url of ['/schedule', '/schedule/calendar', '/schedule/rooms', '/schedule/availability', '/schedule/aides', '/schedule/appointments']) {
    await visitHealthy(page, url);
  }
  for (const role of ['front-desk', 'technician'] as const) {
    await as(page, role);
    await page.goto('/schedule/calendar');
    await expect(page.getByRole('heading', { name: "You don't have access to this page" }), role).toBeVisible();
  }
});
