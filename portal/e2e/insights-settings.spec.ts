import { expect, test } from '@playwright/test';
import { expectAccessible, signInTeacher } from './helpers';

// The dev server seeds the demo projects in tests/dev_server.py.

test('insights shows the overview charts and a state opens Projects filtered', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/teacher/insights');
  await expect(page.getByRole('heading', { name: 'Projects by state' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Last deploy' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: /^Active/ }).first().click();
  await expect(page).toHaveURL(/#\/teacher\/projects\?filter=active/);
});

test('insights tabs keep their address', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/teacher/insights');
  await page.getByRole('button', { name: 'Usage', exact: true }).click();
  await expect(page).toHaveURL(/#\/teacher\/insights\/usage/);
  await page.getByRole('button', { name: 'Traces', exact: true }).click();
  await expect(page.locator('iframe')).toHaveAttribute('src', /embed=traces/);
});

test('settings lists the areas and opens one', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/teacher/settings');
  await expectAccessible(page);
  await page.getByRole('link', { name: /Storage/ }).click();
  await expect(page).toHaveURL(/#\/teacher\/settings\/storage/);
  await expect(page.locator('iframe')).toHaveAttribute('src', /embed=storage/);
  await page.getByRole('button', { name: 'All settings' }).click();
  await expect(page).toHaveURL(/#\/teacher\/settings$/);
});
