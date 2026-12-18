// Switching over (step 8): plain addresses open the new portal by default; a browser can pick classic with ?portal=classic and go back
// with ?portal=new; screens shown inside the new portal (?embed) and sign-in returns never move.
import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

test('plain addresses open the new portal by default, and a browser can pick classic and back', async ({ page }) => {
  await page.goto('/teacher.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/teacher$/);
  await expect(page.getByRole('heading', { name: 'Teacher sign in' })).toBeVisible();
  await expectAccessible(page);

  await page.goto('/teacher.html?portal=classic');
  await expect(page).toHaveURL(/\/teacher\.html$/);
  await expect(page.getByRole('heading', { name: 'Teacher sign in' })).toBeVisible();
  await page.goto('/student.html');
  await expect(page).toHaveURL(/\/student\.html$/);

  await page.goto('/teacher.html?portal=new');
  await expect(page).toHaveURL(/\/app\/index\.html#\/teacher$/);
  await page.goto('/student.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/student$/);
  await page.goto('/index.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/$/);

  await page.goto('/teacher.html?embed=library');
  await expect(page).toHaveURL(/embed=library/);
  await page.goto('/student.html?github=connected');
  await expect(page).toHaveURL(/\/student\.html\?github=connected$/);
});
