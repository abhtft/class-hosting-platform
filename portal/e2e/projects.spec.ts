import { expect, test } from '@playwright/test';
import { expectAccessible, signInTeacher } from './helpers';

// The dev server seeds the demo projects (Alice, Bob and others) in tests/dev_server.py.

test('projects show as cards and filter from the address', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/projects');
  await expect(page.getByRole('list', { name: 'Projects' }).getByRole('listitem').first()).toBeVisible();
  await page.getByRole('searchbox').fill('alice');
  await expect(page).toHaveURL(/q=alice/);
  await expect(page.getByRole('list', { name: 'Projects' }).getByRole('listitem')).toHaveCount(1);
  await expectAccessible(page);
});

test('a new project shows its token once created', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/projects');
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('User name (optional)').fill('Esha Test');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('new-token')).not.toBeEmpty();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();
  await expect(page.getByText('Esha Test').first()).toBeVisible();
});

test('the table extends selected projects and opens one', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/projects?view=table');
  await page.locator('tr[data-selected]').first().getByRole('checkbox').click();
  await expect(page.getByRole('toolbar')).toContainText('1 selected');
  await page.getByRole('button', { name: 'Extend…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Extend' }).click();
  await expect(page.getByText('Extended 1 project')).toBeVisible();
  await page.locator('tr[data-selected] a').first().click();
  await expect(page).toHaveURL(/#\/admin\/projects\/.+/);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Project token' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'People' })).toBeVisible();
  await expect(dialog.locator('iframe')).toHaveCount(0); // native since retiring the classic portal (phase 4)
  await dialog.getByRole('button', { name: 'Set public name…' }).click();
  await expect(page.getByRole('dialog', { name: /public name/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#\/admin\/projects\?view=table/);
});
