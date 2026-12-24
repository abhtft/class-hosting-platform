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
  await dialog.getByRole('tab', { name: 'Access' }).click();
  await expect(dialog.getByRole('heading', { name: 'Project token' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'People' })).toBeVisible();
  await expect(dialog.locator('iframe')).toHaveCount(0); // native since retiring the classic portal (phase 4)
  await dialog.getByRole('tab', { name: 'Overview' }).click();
  await dialog.getByRole('button', { name: 'Set public name…' }).click();
  await expect(page.getByRole('dialog', { name: /public name/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#\/admin\/projects\?view=table/);
});

test('a project is tagged, gets a card and goes on the store and off it again', async ({ page, request, baseURL }) => {
  await signInTeacher(page);
  await page.goto('#/admin/projects?q=alice');
  await page.getByRole('list', { name: 'Projects' }).getByRole('link').first().click();
  const store = page.getByRole('dialog').locator('section', { has: page.getByRole('heading', { name: 'Tag and store', exact: true }) }).last();
  await expect(store.getByRole('button', { name: 'Test' })).toHaveAttribute('aria-pressed', 'true');
  await expect(store.getByRole('switch')).toHaveCount(0); // a test has nothing to show
  await store.getByRole('button', { name: 'Client' }).click();
  await expect(store.getByRole('switch', { name: 'Show on store' })).toBeDisabled();
  await store.getByRole('button', { name: 'Edit card…' }).click();
  const form = page.getByRole('dialog', { name: /Store card/ });
  await form.getByLabel('Name on the card').fill('Alice Studio site');
  await form.getByLabel('Business category').fill('Services and agencies');
  await form.getByLabel('One line about it').fill('Shows the studio and takes enquiries');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(store).toContainText('Tick that the business agreed to be shown.');
  await store.getByLabel('The business agreed to be shown').click();
  const show = store.getByRole('switch', { name: 'Show on store' });
  await expect(show).toBeEnabled();
  await show.click();
  await expect(show).toBeChecked();
  const list = async () => (await (await request.get(new URL('/api/store-list', baseURL).href)).json()) as { items: unknown[]; clients: { name: string }[] };
  expect((await list()).clients.map((c) => c.name)).toEqual(['Alice Studio site']);
  await expectAccessible(page);
  await store.getByRole('button', { name: 'Test' }).click(); // a new tag asks first, then takes it off
  await page.getByRole('dialog', { name: /off the store/ }).getByRole('button', { name: 'Change the tag' }).click();
  await expect(store.getByRole('button', { name: 'Test' })).toHaveAttribute('aria-pressed', 'true');
  expect((await list()).clients).toEqual([]);
});

test('the owner makes a new token and the project shows its tag on the card', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/projects?q=alice');
  const card = page.getByRole('list', { name: 'Projects' }).getByRole('listitem').first();
  await expect(card.getByText('Test', { exact: true })).toBeVisible();
  await card.getByRole('link').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Access' }).click();
  await dialog.getByRole('button', { name: 'New token…' }).click();
  await page.getByRole('dialog', { name: /Make a new token for/ }).getByRole('button', { name: 'Make a new token' }).click();
  await expect(page.getByText('New token made. Copy it for the user.')).toBeVisible();
  await dialog.getByRole('button', { name: /^Show:/ }).click();
  await expect(dialog.getByText(/^mds_[A-Za-z0-9_-]{22}$/)).toBeVisible();
});
