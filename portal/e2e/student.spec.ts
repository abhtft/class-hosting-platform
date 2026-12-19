import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, openSection, signInTeacher } from './helpers';

// The dev server's student tokens are random, so each test makes a fresh project as the teacher and signs in with its token.
async function newStudentToken(page: Page, name: string) {
  await signInTeacher(page);
  const token = await page.evaluate(async (studentName) => {
    const r = await fetch('/api/admin/tokens', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${sessionStorage.getItem('session-teacher')}` },
      body: JSON.stringify({ days: 30, student_name: studentName }),
    });
    return (await r.json()).token as string;
  }, name);
  await page.evaluate(() => sessionStorage.removeItem('session-teacher'));
  return token;
}

async function signInStudent(page: Page, name: string) {
  const token = await newStudentToken(page, name);
  await page.goto('#/workspace');
  await page.getByLabel('Your token').fill(token);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('a student signs in with a token and sees the overview', async ({ page }) => {
  await signInStudent(page, 'Neha Test');
  await expect(page.getByText('Your site address')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Next steps' }).getByRole('listitem').first()).toContainText('Upload your site');
  await expectAccessible(page);
});

test('publish shows the steps and the upload card', async ({ page, isMobile }) => {
  await signInStudent(page, 'Omar Test');
  await openSection(page, 'Publish', isMobile);
  await expect(page).toHaveURL(/#\/workspace\/publish/);
  await expect(page.locator('li[data-step="upload"]')).toHaveAttribute('data-state', 'current');
  await expect(page.locator('iframe')).toHaveCount(0); // native since retiring the classic portal (phase 3)
  await expect(page.getByRole('button', { name: 'Choose folder' })).toBeVisible();
  await expect(page.getByText('Start here')).toBeVisible();
  await expectAccessible(page);
});

test('leads and settings open', async ({ page }) => {
  await signInStudent(page, 'Priya Test');
  await page.goto('#/workspace/leads');
  await expect(page.getByRole('heading', { level: 1, name: 'Leads and feedback' })).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.goto('#/workspace/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0); // native since retiring the classic portal (phase 3)
  await expectAccessible(page);
});
