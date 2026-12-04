import { test, expect } from '@playwright/test';
import { E2E_PASSWORD, who } from './people';
import { signIn } from './helpers';

/**
 * One workshop: the structure page is its Departments, each with its
 * headcount. A department is added there; a system department (the
 * Workshop) can never be switched off.
 */
test('departments: real, added and protected', async ({ page }) => {
  await signIn(page, who('owner').email, E2E_PASSWORD);
  await page.goto('/structure');
  await expect(page.getByRole('heading', { name: 'Departments', level: 1 })).toBeVisible();
  // No business units or branches on screen.
  await expect(page.getByText('Business unit', { exact: false })).toHaveCount(0);
  const panel = page.getByRole('region', { name: 'Departments' });
  await expect(panel.getByRole('listitem').filter({ hasText: 'Mechanical' }).first()).toBeVisible();
  const name = `Customer Care ${Date.now() % 10000}`;
  await panel.getByText('+ Add a department').click();
  await panel.getByRole('textbox', { name: 'New department name' }).fill(name);
  await panel.getByRole('button', { name: 'Add department' }).click();
  await expect(page.getByText('Department added.')).toBeVisible();
  await expect(page.getByText(name)).toBeVisible();
  // A system department cannot be switched off (no button at all): the Workshop.
  const workshop = page.getByRole('region', { name: 'Departments' }).getByRole('listitem').filter({ hasText: /^Workshop/ });
  await expect(workshop).toHaveCount(1);
  await expect(workshop.getByRole('button', { name: 'Switch off' })).toHaveCount(0);
});
