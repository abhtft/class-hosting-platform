import { expect, test } from '@playwright/test';
import { expectAccessible, signInTeacher } from './helpers';

// The dev server seeds Bob with a pending request for more time (tests/dev_server.py).

test('home shows the numbers and what needs the teacher', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/teacher');
  await expect(page.getByRole('heading', { name: /Good (morning|afternoon|evening)/ })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Needs you' }).getByRole('listitem').first()).toContainText('Bob');
  await expectAccessible(page);
});

test('the inbox filters by kind and approves more time', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/teacher/inbox');
  const list = page.getByRole('list', { name: 'Inbox' });
  await expect(list).toContainText('Need more time for my final project');
  await page.getByRole('button', { name: /^More time/ }).click();
  await expect(page).toHaveURL(/kind=time/);
  await expectAccessible(page);
  await list.getByRole('listitem').filter({ hasText: 'Bob' }).getByRole('button', { name: 'Approve…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved')).toBeVisible();
  await expect(page.getByText('Nothing of this kind is waiting.')).toBeVisible();
});
