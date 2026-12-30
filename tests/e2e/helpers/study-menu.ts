import { expect, type Page } from '@playwright/test';

/** Opens the Study header's ⋯ menu, which holds every control the slim header row leaves out. */
export async function openStudyMenu(page: Page): Promise<void> {
  const menu = page.getByTestId('study-more-menu');
  if (!(await menu.isVisible())) await page.getByTestId('study-more-menu-btn').click();
  await expect(menu).toBeVisible();
}

/** Opens the ⋯ menu and presses one of its items, by test id. */
export async function pressInStudyMenu(page: Page, testId: string): Promise<void> {
  await openStudyMenu(page);
  await page.getByTestId(testId).click();
}
