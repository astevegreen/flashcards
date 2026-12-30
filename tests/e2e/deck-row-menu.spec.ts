import { expect, test } from '@playwright/test';
import { deckRow, openDeckMenu, startInLibrary } from './helpers/library.ts';

test.describe('Deck row ⋯ menu', () => {
  test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

  test('on a row low on a small phone it opens upwards, whole', async ({ page }) => {
    await startInLibrary(page, 'deckrowmenu');
    const row = deckRow(page);
    const trigger = row.locator('[data-testid^="deck-menu-btn-"]');
    // Put ⋯ at 70% of the screen height, above the tab bar, with too little room below it.
    await trigger.evaluate((el) => {
      window.scrollBy(0, el.getBoundingClientRect().bottom - window.innerHeight * 0.7);
    });
    const below = await trigger.evaluate(
      (el) => window.innerHeight - el.getBoundingClientRect().bottom,
    );
    expect(below).toBeLessThan(200);

    const menu = await openDeckMenu(row);
    expect(await menu.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    await expect(menu.getByRole('button', { name: 'Options' })).toBeInViewport({ ratio: 1 });

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
