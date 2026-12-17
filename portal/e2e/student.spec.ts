import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, signInTeacher } from './helpers';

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
  await page.goto('#/student');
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

test('publish shows the steps and the upload card', async ({ page }) => {
  await signInStudent(page, 'Omar Test');
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Publish' }).click();
  await expect(page).toHaveURL(/#\/student\/publish/);
  await expect(page.locator('li[data-step="upload"]')).toHaveAttribute('data-state', 'current');
  await expect(page.locator('iframe')).toHaveAttribute('src', /embed=github%2Cdeploy%2Cguide/);
  await expectAccessible(page);
});

test('leads and settings open', async ({ page }) => {
  await signInStudent(page, 'Priya Test');
  await page.goto('#/student/leads');
  await expect(page.getByRole('heading', { level: 1, name: 'Leads and feedback' })).toBeVisible();
  await page.goto('#/student/settings');
  await expect(page.locator('iframe')).toHaveAttribute('src', /embed=settings/);
});
