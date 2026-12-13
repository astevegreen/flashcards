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
    await expect(splash).toHaveAttribute('aria-label', 'glōssa');
    const art = splash.locator('img.boot-splash-light');
    await expect(art).toBeVisible();
    await expect(splash.locator('img.boot-splash-dark')).toBeHidden();
    // The reload line waits 15 s: a boot that works never shows it.
    await expect(page.locator('#boot-late')).toBeHidden();
    // Centred on the page, on a background that is not the browser's default white or black.
    const box = await art.boundingBox();
    const viewport = page.viewportSize();
    expect(box && viewport).toBeTruthy();
    if (box && viewport) {
      expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(2);
      expect(Math.abs(box.y + box.height / 2 - viewport.height / 2)).toBeLessThan(2);
    }
    const background = await page.evaluate(
      () => getComputedStyle(document.querySelector('.boot-splash') as Element).backgroundColor,
    );
    expect(background).toMatch(/rgb\(244, 242, 230\)|rgb\(10, 18, 31\)/);
  });

  test('follows the dark colour scheme', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.route('**/*.{js,ts,tsx}', (route) => route.abort());
    await page.goto('/?device=splash-b');
    const splash = page.locator('#root > .boot-splash');
    await expect(splash).toBeVisible();
    await expect(splash.locator('img.boot-splash-dark')).toBeVisible();
    await expect(splash.locator('img.boot-splash-light')).toBeHidden();
    const colors = await page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('.boot-splash') as Element);
      return [s.backgroundColor, s.color];
    });
    expect(colors).toEqual(['rgb(10, 18, 31)', 'rgb(248, 244, 236)']);
  });

  test('is replaced by the app once it has booted', async ({ page }) => {
    await page.goto('/?device=splash-c');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.locator('#root > .boot-splash')).toHaveCount(0);
    await expect(page.locator('#boot-stuck')).toBeHidden();
  });

  test('offers a retry when IndexedDB never opens, which boots the app', async ({ page }) => {
    test.setTimeout(60_000);
    // A load after `stall` is set gets IndexedDB opens that never answer (a broken WebView); the
    // load after that one opens as usual.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('stall') !== '1') return;
      sessionStorage.removeItem('stall');
      Object.defineProperty(IDBFactory.prototype, 'open', { value: () => ({}) });
    });
    // A returning learner: the collection exists (a fresh install reads nothing from an open).
    await page.goto('/?device=splash-d');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.evaluate(() => sessionStorage.setItem('stall', '1'));
    await page.reload();
    const stuck = page.locator('#boot-stuck');
    // The collection gets 10 s to open (`BOOT_OPEN_TIMEOUT_MS`).
    await expect(stuck).toBeVisible({ timeout: 20_000 });
    await expect(stuck).toContainText('taking too long to open');
    await stuck.getByRole('link', { name: 'Try again' }).click();
    await expect(page.getByTestId('study-card')).toBeVisible({ timeout: 20_000 });
    await expect(stuck).toBeHidden();
  });
});
