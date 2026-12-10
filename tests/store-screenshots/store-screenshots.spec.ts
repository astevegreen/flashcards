import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { keepSettingsOpen } from '../e2e/helpers/settings.ts';

/**
 * Captures the store-listing screenshots from the sample decks (`?device=` boots with them).
 * Output: `store-screenshots-out/<size>/<nn>-<screen>.png` (gitignored). Run: `pnpm screenshots:store`.
 * Sizes are CSS viewports; the pixel size is viewport x deviceScaleFactor.
 */
interface Size {
  name: string;
  width: number;
  height: number;
  scale: number;
  touch: boolean;
}

const SIZES: readonly Size[] = [
  // 412x732 at 2.625 = 1081x1921 px (Play phone 9:16)
  { name: 'phone', width: 412, height: 732, scale: 2.625, touch: true },
  // 600x960 at 2 = 1200x1920 px
  { name: 'tablet-7in', width: 600, height: 960, scale: 2, touch: true },
  // 800x1280 at 2 = 1600x2560 px
  { name: 'tablet-10in', width: 800, height: 1280, scale: 2, touch: true },
  { name: 'desktop-1920x1080', width: 1920, height: 1080, scale: 1, touch: false },
  { name: 'desktop-1366x768', width: 1366, height: 768, scale: 1, touch: false },
];

const OUT = 'store-screenshots-out';

async function shot(page: Page, size: Size, index: number, screen: string): Promise<void> {
  // Let layout and transitions settle.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        void document.fonts.ready.then(() => requestAnimationFrame(() => setTimeout(resolve, 400)));
      }),
  );
  await page.screenshot({
    path: `${OUT}/${size.name}/${String(index).padStart(2, '0')}-${screen}.png`,
  });
}

for (const size of SIZES) {
  test(`store screenshots: ${size.name}`, async ({ browser }) => {
    mkdirSync(`${OUT}/${size.name}`, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.scale,
      hasTouch: size.touch,
      isMobile: size.touch,
    });
    await keepSettingsOpen(context);
    const page = await context.newPage();
    await page.goto(`/?device=store-${size.name}`);

    // 1-2. Study: front, then answer.
    await expect(page.getByTestId('study-card')).toBeVisible();
    await shot(page, size, 1, 'study-front');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('card-back')).toBeVisible();
    await shot(page, size, 2, 'study-answer');

    // 3. Library (the Decks screen).
    await page.getByRole('button', { name: 'Decks' }).first().click();
    await expect(page.getByTestId('import-export-btn')).toBeVisible();
    await shot(page, size, 3, 'library');

    // Install the starter dictionary packs in Settings (also the Settings screenshot).
    await page.getByRole('button', { name: 'Settings' }).first().click();
    for (const id of ['dict-krdict', 'dict-hanja-unihan']) {
      await expect(page.getByTestId(`pack-row-${id}`)).toBeVisible({ timeout: 15_000 });
      await page.getByTestId(`pack-install-btn-${id}`).click();
      await expect(page.getByTestId(`pack-installed-badge-${id}`)).toBeVisible({
        timeout: 15_000,
      });
    }
    await shot(page, size, 5, 'settings');

    // 4. Dictionary browse.
    await page.getByRole('button', { name: 'Library', exact: true }).first().click();
    await page.getByTestId('browse-tab-dictionary').click();
    await expect(page.getByTestId('dictionary-panel')).toBeVisible();
    await expect(page.getByTestId('dictionary-home')).toBeVisible({ timeout: 10_000 });
    await shot(page, size, 4, 'dictionary');

    await context.close();
  });
}
