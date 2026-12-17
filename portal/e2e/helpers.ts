import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const TEACHER = { username: 'teacher', password: 'teacher-pass-123' };

export async function signInTeacher(page: Page) {
  await page.goto('#/teacher');
  await page.getByLabel('Username').fill(TEACHER.username);
  await page.getByLabel('Password').fill(TEACHER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
}

/** No serious or critical accessibility problem on the page as it is now (WCAG 2.1 AA rules). */
export async function expectAccessible(page: Page, exclude: string[] = ['iframe']) {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  for (const selector of exclude) builder = builder.exclude(selector);
  const { violations } = await builder.analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}
