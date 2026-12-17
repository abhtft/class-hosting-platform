import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const TEACHER = { username: 'teacher', password: 'teacher-pass-123' };

export async function signInTeacher(page: Page) {
  await page.goto('#/teacher');
  await page.getByLabel('Username').fill(TEACHER.username);
  await page.getByLabel('Password').fill(TEACHER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#main')).toBeVisible();
  await expect(page.getByLabel('Username')).toHaveCount(0);
}

/** No serious or critical accessibility problem on the page as it is now (WCAG 2.1 AA rules). */
export async function expectAccessible(page: Page, exclude: string[] = ['iframe']) {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  for (const selector of exclude) builder = builder.exclude(selector);
  const { violations } = await builder.analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  // Each problem names the rule, the element and axe's own reason (for contrast: both colours and the ratio), so a failure says what to fix.
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}: ${(n.failureSummary || '').replace(/\s+/g, ' ')}`))).toEqual([]);
}

/** Opens a teacher or student section from the main navigation; on a phone the navigation sits behind the Menu button. */
export async function openSection(page: Page, name: string, isMobile: boolean) {
  if (isMobile) await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('link', { name, exact: true }).last().click();
}
