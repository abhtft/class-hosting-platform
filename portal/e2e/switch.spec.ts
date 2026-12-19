// Retiring the classic portal: every address of the classic pages opens the new portal, also in a browser that once picked the classic pages
// or an old ?embed address (the classic screens are gone since phase 6).
import { expect, test } from '@playwright/test';
import { expectAccessible } from './helpers';

test('plain addresses always open the new portal, and an old classic pick is forgotten', async ({ page }) => {
  await page.goto('/teacher.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/admin$/);
  await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
  await expectAccessible(page);

  await page.evaluate(() => localStorage.setItem('portal-choice', 'classic'));
  await page.goto('/teacher.html?portal=classic');
  await expect(page).toHaveURL(/\/app\/index\.html#\/admin$/);
  expect(await page.evaluate(() => localStorage.getItem('portal-choice'))).toBeNull();
  await page.goto('/student.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/workspace$/);
  await page.goto('/index.html');
  await expect(page).toHaveURL(/\/app\/index\.html#\/$/);

  await page.goto('/teacher.html?embed=library');
  await expect(page).toHaveURL(/\/app\/index\.html#\/admin$/); // the classic screens are gone, so ?embed forwards too
  await page.goto('/student.html?github=connected');
  await expect(page).toHaveURL(/\/app\/index\.html#\/workspace\/projects\?github=connected$/);
});

test("an admin's Google return finishes in the new portal, never on the classic page", async ({ page }) => {
  await page.goto('/app/index.html#/');
  await page.evaluate(() => sessionStorage.setItem('google-pkce', JSON.stringify({ verifier: 'v', state: 'other', purpose: 'admin' })));
  await page.goto('/student.html?code=abc&state=xyz');
  await expect(page).toHaveURL(/\/app\/index\.html#\/signin$/);
  await expect(page.getByRole('heading', { name: 'Sign-in not finished' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('The sign-in could not be finished. Start it again.');
});
