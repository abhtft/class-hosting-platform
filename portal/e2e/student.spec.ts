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

test('the user sees the same numbers and graphs, and a read-only list with hidden contacts', async ({ page, isMobile }) => {
  const now = Math.floor(Date.now() / 1000);
  await page.route('**/api/student/me', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    await route.fulfill({ response: res, json: { ...json, token: { ...json.token, leads: { available: true, enabled: true } } } });
  });
  await page.route('**/api/student/leads', (route) => route.fulfill({ json: {
    enabled: true, unmasked: false, total: 3, statuses: { new: 2, contacted: 0, qualified: 0, won: 1, lost: 0, spam: 0 }, last14: [], sources: { direct: 2, instagram: 1 },
    channels: { form: 2, whatsapp: 1 }, overview: { total: 3, week: 2, week_before: 1, created: [now, now - 86400, now - 9 * 86400] },
    leads: [1, 2, 3].map((n) => ({ id: `l${n}`, slug: 'mine', created_at: now - n * 9000, name: 'As***', phone: '+9198xxxxxx10', email: '', interests: ['Maths'], status: n === 3 ? 'won' : 'new', level: 'interested', channel: n === 2 ? 'whatsapp' : 'form' })),
  } }));
  await signInStudent(page, 'Lata Test');
  await openSection(page, 'Leads and feedback', isMobile);
  for (const name of ['Funnel', 'New leads per day', 'Where leads come from']) await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('+9198xxxxxx10').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /As\*\*\*/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Link' }).click();
  await expect(page.getByText('instagram').first()).toBeVisible();
  await page.getByRole('button', { name: 'Channel' }).click();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${isMobile ? 'phone' : 'laptop'}-user.png`, fullPage: true });
  await expectAccessible(page);
});
