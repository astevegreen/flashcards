import { expect, test } from '@playwright/test';

/**
 * The boot splash (owner, Android notes 5 Dec 2026): `index.html` paints the icon and name on the
 * theme background before any script runs, and the app's first render replaces it.
 */
test.describe('boot splash', () => {
  test('is in the served HTML, and shows while the scripts have not run', async ({ page }) => {
    // No script ever arrives: what the page shows is the HTML alone.
    await page.route('**/*.{js,ts,tsx}', (route) => route.abort());
    await page.goto('/?device=splash-a');
    const splash = page.locator('#root > .boot-splash');
    await expect(splash).toBeVisible();
    await expect(splash.locator('svg')).toBeVisible();
    await expect(splash.getByText('Flashcards', { exact: true })).toBeVisible();
    // The reload line waits 15 s: a boot that works never shows it.
    await expect(page.locator('#boot-late')).toBeHidden();
    // Centred on the page, on a background that is not the browser's default white or black.
    const box = await splash.locator('svg').boundingBox();
    const viewport = page.viewportSize();
    expect(box && viewport).toBeTruthy();
    if (box && viewport) {
      expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(2);
      expect(Math.abs(box.y + box.height / 2 - viewport.height / 2)).toBeLessThan(2);
    }
    const background = await page.evaluate(
      () => getComputedStyle(document.documentElement).background,
    );
    expect(background).toMatch(/rgb\(248, 250, 252\)|rgb\(11, 17, 32\)/);
  });

  test('follows the dark colour scheme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.route('**/*.{js,ts,tsx}', (route) => route.abort());
    await page.goto('/?device=splash-b');
    await expect(page.locator('.boot-splash')).toBeVisible();
    const colors = await page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('.boot-splash') as Element);
      return [s.backgroundColor, s.color];
    });
    expect(colors).toEqual(['rgb(11, 17, 32)', 'rgb(241, 245, 249)']);
  });

  test('is replaced by the app once it has booted', async ({ page }) => {
    await page.goto('/?device=splash-c');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.locator('.boot-splash')).toHaveCount(0);
  });
});
