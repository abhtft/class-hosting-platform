import { expect, test } from '@playwright/test';
import { expectAccessible, signInTeacher } from './helpers';

test('the start page offers the teacher, the student and the client door', async ({ page }) => {
  await page.goto('#/');
  await expect(page.getByRole('heading', { name: 'Margdarshak Apps' })).toBeVisible();
  await expect(page.getByRole('link', { name: /I run the platform/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /I build an app or site/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /I am a client/ })).toHaveAttribute('href', '../leads.html#start');
  await expect(page.getByRole('link', { name: /Open the user guide/ })).toHaveAttribute('href', '../guide.html');
  await expectAccessible(page);
  await expect(page).toHaveScreenshot('landing.png');
});

test('a teacher signs in, moves through the sections and the address follows', async ({ page, isMobile }) => {
  await signInTeacher(page);
  for (const name of ['Leads', 'Projects', 'Settings']) {
    if (isMobile) await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('link', { name, exact: true }).last().click();
    await expect(page).toHaveURL(new RegExp(`#/admin/${name.toLowerCase()}`));
  }
  await page.reload();
  await expect(page).toHaveURL(/#\/admin\/settings/);
});

test('Ctrl+K opens the palette and jumps to a page', async ({ page }) => {
  await signInTeacher(page);
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder(/Type a page/).fill('Library');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/admin\/library/);
});

test('the theme switch changes the whole page', async ({ page }) => {
  await page.goto('#/');
  await page.getByRole('button', { name: 'Theme' }).click();
  await page.getByRole('menuitemradio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectAccessible(page);
});

test('the signed-in shell is accessible', async ({ page }) => {
  await signInTeacher(page);
  await expectAccessible(page);
});

test('the library is a native screen, with no classic page inside', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/library');
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
});
