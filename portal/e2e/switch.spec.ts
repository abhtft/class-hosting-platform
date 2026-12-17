// Switching over (step 8): a browser picks the new portal with ?portal=new and goes back with ?portal=classic; screens shown inside the new
// portal (?embed) and sign-in returns never move. The default stays classic unless the publish ran with PORTAL_NEW_DEFAULT=1.
import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

test('a plain address stays classic until this browser picks the new portal, and the pick can be undone', async ({ page }) => {
  await page.goto('/teacher.html');
  await expect(page).toHaveURL(/\/teacher\.html$/);
  await expect(page.getByRole('heading', { name: 'Teacher sign in' })).toBeVisible();

  await page.goto('/teacher.html?portal=new');
  await expect(page).toHaveURL(/\/app\/index\.html#\/teacher$/);
  await page.goto('/student.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/student$/);
  await page.goto('/index.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/$/);
  await expectAccessible(page);

  await page.goto('/teacher.html?embed=library');
  await expect(page).toHaveURL(/embed=library/);
  await page.goto('/student.html?github=connected');
  await expect(page).toHaveURL(/\/student\.html\?github=connected$/);

  await page.goto('/teacher.html?portal=classic');
  await expect(page).toHaveURL(/\/teacher\.html$/);
  await page.goto('/student.html');
  await expect(page).toHaveURL(/\/student\.html$/);
});
