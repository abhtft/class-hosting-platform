import { expect, test } from '@playwright/test';
import { expectAccessible, signInTeacher } from './helpers';

// The dev server seeds 48 made-up leads on the sites alice and bob (tests/dev_server.py).

test('the leads screen shows the numbers, the funnel and the board', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/leads');
  await expect(page.getByRole('heading', { name: 'Funnel' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'New' }).getByRole('listitem').first()).toBeVisible();
  await expectAccessible(page);
});

test('a lead moves on the board with its menu, and Undo puts it back', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/leads');
  const newColumn = page.getByRole('region', { name: 'New' });
  await expect(newColumn.getByRole('listitem').first()).toBeVisible();
  const before = await newColumn.getByRole('listitem').count();
  await newColumn.getByRole('listitem').first().getByRole('button', { name: 'Move to…' }).click();
  await page.getByRole('menuitem', { name: 'Contacted' }).click();
  await expect(newColumn.getByRole('listitem')).toHaveCount(before - 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(newColumn.getByRole('listitem')).toHaveCount(before);
});

test('the table filters, selects and changes many leads at once', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/leads?view=table&site=bob');
  await expect(page).toHaveURL(/site=bob/);
  const rows = page.locator('tr[data-selected]');
  await expect(rows.first()).toBeVisible();
  await rows.nth(0).getByRole('checkbox').check();
  await rows.nth(1).getByRole('checkbox').check();
  await expect(page.getByText('2 selected')).toBeVisible();
  await page.getByRole('button', { name: 'Set status' }).click();
  await page.getByRole('menuitem', { name: 'Qualified' }).click();
  await expect(page.getByText('2 leads moved to Qualified')).toBeVisible();
  await expectAccessible(page);
});

test('a lead opens at its own address, and the address survives a reload', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/leads?view=table');
  await page.locator('tr[data-selected]').first().getByRole('button').first().click();
  await expect(page).toHaveURL(/#\/admin\/leads\/[a-z0-9-]+~/);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Came from')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('dialog').getByText('Came from')).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#\/admin\/leads\?view=table/);
});

test('lead clients can be viewed and managed from the Leads screen', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/leads');
  await page.getByRole('button', { name: 'Clients' }).click();
  await expect(page).toHaveURL(/clients=1/);
  const dialog = page.getByRole('dialog', { name: 'Lead clients' });
  await expect(dialog.getByText('Alice Studio')).toBeVisible();
  await expect(dialog.getByText('owner@example.com')).toBeVisible();
  await expectAccessible(page);
});

test('the client form asks for one owner and marks a site another business has', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/leads?clients=1');
  const dialog = page.getByRole('dialog', { name: 'Lead clients' });
  await dialog.getByRole('button', { name: 'Add client' }).click();
  await expect(dialog.getByLabel('Owner’s Google e-mail')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Add person' })).toHaveCount(0);
  await expect(dialog.getByText('in Alice Studio').first()).toBeVisible();
  await expectAccessible(page);
});

test('taps show beside the leads, Coverage warns, and tagging a site offers its lead card', async ({ page }) => {
  await signInTeacher(page);
  await page.goto('#/admin/leads');
  const taps = page.getByRole('region', { name: 'Taps on contact links' });
  await expect(taps).toContainText('18 Call');
  await expect(taps).toContainText('17 WhatsApp');
  await expect(page.getByText('1 site has contact links that nobody captures.')).toBeVisible();
  await expect(page.getByRole('row', { name: /frank/ })).toContainText('Not captured');
  await expectAccessible(page);

  await page.getByRole('row', { name: /frank/ }).getByRole('button', { name: 'frank' }).click();
  const store = page.getByRole('dialog').locator('section', { has: page.getByRole('heading', { name: 'Tag and store', exact: true }) }).last();
  const offer = page.getByRole('dialog', { name: 'Switch the lead card on for frank?' });
  await store.getByRole('button', { name: 'Client' }).click();
  await offer.getByRole('button', { name: 'Cancel' }).click(); // nothing is switched on without a click
  await store.getByRole('button', { name: 'Internal' }).click();
  await offer.getByRole('button', { name: 'Switch on' }).click();
  await expect(page.getByText('Lead card on for frank').first()).toBeVisible();
  await page.goto('#/admin/leads?site=frank');
  await expect(page.getByRole('row', { name: /frank/ }).first()).toContainText('On');
  await expect(page.getByText('nobody captures')).toHaveCount(0);
});

test('the owner names an outside site and copies its script line', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signInTeacher(page);
  await page.goto('#/admin/projects?q=alice');
  await page.getByRole('list', { name: 'Projects' }).getByRole('listitem').first().getByRole('link').first().click();
  await page.getByRole('dialog').getByRole('tab', { name: 'Features' }).click();
  const card = page.getByRole('dialog').locator('section', { has: page.getByRole('heading', { name: 'Lead card', exact: true }) }).last();
  await expect(card.getByRole('button', { name: 'Copy script line' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Outside sites…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Outside sites for alice' });
  await dialog.getByLabel('Addresses').fill('https://www.old-site.example/');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText('https://www.old-site.example', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Copy script line' }).click();
  await expect(page.getByText('Script line copied').first()).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('data-site="alice"');
});
