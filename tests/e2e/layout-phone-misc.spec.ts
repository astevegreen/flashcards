import { expect, test, type Page } from '@playwright/test';
import { deckRow, openLibrary, openMoreOptions } from './helpers/library.ts';

/**
 * Phone layout fixes (320 and 390 px): the dictionary install card, Courses card, Import panel,
 * Words filters and the Deck options disclosure. Each screen must not scroll sideways, and its
 * controls must sit inside the viewport.
 */

const SIZES = [320, 390] as const;

async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => (document.scrollingElement ?? document.documentElement).scrollWidth - innerWidth,
  );
  expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(1);
}

async function expectInsideViewport(page: Page, selector: string, width: number): Promise<void> {
  const boxes = await page
    .locator(selector)
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  }
}

for (const width of SIZES) {
  test.describe(`${width} px phone`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });

    test('Words filters start at the left edge and fit', async ({ page }) => {
      await page.goto(`/?device=miscwords${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page
        .getByRole('button', { name: 'Library', exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await expect(page.getByTestId('browse-state-filter')).toBeVisible();
      await expectNoSidewaysScroll(page);
      await expectInsideViewport(
        page,
        '[aria-label="Filter by deck"], [data-testid="browse-state-filter"], [data-testid="needs-review-filter"]',
        width,
      );
      await page.screenshot({
        path: `${process.env['SHOT_DIR'] ?? 'test-results'}/words-${width}.png`,
      });
      // No empty gutter on the left, and no select squeezed to a sliver beside the search box.
      // The "Deck" word and its select form one label group; the group starts at the left edge.
      const group = await page
        .locator('label:has(select[aria-label="Filter by deck"])')
        .boundingBox();
      expect(group?.x ?? 999).toBeLessThanOrEqual(24);
      const deck = await page.getByLabel('Filter by deck').boundingBox();
      expect(deck?.width ?? 0).toBeGreaterThanOrEqual(120);
      // The State group fits too (no sideways scroll was checked above).
      const state = await page
        .locator('label:has(select[data-testid="browse-state-filter"])')
        .boundingBox();
      expect((state?.x ?? 999) + (state?.width ?? 999)).toBeLessThanOrEqual(width + 1);
      expect(
        (await page.getByTestId('browse-state-filter').boundingBox())?.width ?? 0,
      ).toBeGreaterThanOrEqual(120);
    });

    test('Library search starts at the title edge and the study chip shows its whole label', async ({
      page,
    }) => {
      await page.goto(`/?device=miscsearch${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      // The header row never wraps, so at 320 px the chip may truncate (its title holds the full
      // text); where the row has room (390 px) the whole label shows.
      const chip = page.getByTestId('study-options-btn');
      await expect(chip).toBeVisible();
      await expectInsideViewport(page, '[data-testid="study-options-btn"]', width);
      if (width >= 390) {
        const clipped = await chip.evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(clipped, 'study options label must not be truncated').toBeLessThanOrEqual(1);
      }
      await expectNoSidewaysScroll(page);
      await page
        .getByRole('button', { name: 'Library', exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await expect(page.getByTestId('browse-state-filter')).toBeVisible();
      const title = await page.locator('h1').boundingBox();
      const search = await page.getByLabel('Search notes by text or tag').boundingBox();
      expect(search?.x ?? 999).toBeLessThanOrEqual((title?.x ?? 0) + 1);
      await expectNoSidewaysScroll(page);
    });

    test('Deck options show the basics and keep the rest under More options', async ({ page }) => {
      await page.goto(`/?device=miscdeck${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await openLibrary(page);
      const row = deckRow(page);
      await row.getByRole('button', { name: 'Options' }).click();
      await expect(row.getByText('New cards / day')).toBeVisible();
      await expect(row.getByText('New card order')).toBeVisible();
      await expect(row.getByLabel('Target retention')).toBeHidden();
      await openMoreOptions(row);
      await expect(row.getByLabel('Target retention')).toBeVisible();
      await expect(row.getByLabel('Deck day start hour')).toBeVisible();
      await expectNoSidewaysScroll(page);
    });

    test('Courses card fits', async ({ page }) => {
      await page.goto(`/?device=misccourse${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await openLibrary(page);
      const panel = page.getByTestId('courses-panel');
      await expect(panel).toBeVisible();
      await panel.scrollIntoViewIfNeeded();
      await expectNoSidewaysScroll(page);
      await expectInsideViewport(page, '[data-testid^="course-card-"] button', width);
      await expectInsideViewport(page, '[data-testid^="course-item-"]', width);
      await panel.screenshot({
        path: `${process.env['SHOT_DIR'] ?? 'test-results'}/courses-${width}.png`,
      });
    });

    test('Import panel is as tall as its content, not a fixed block', async ({ page }) => {
      await page.goto(`/?device=miscimport${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await openLibrary(page);
      await page.getByTestId('import-export-btn').click();
      await page.getByTestId('import-export-tab-create').click();
      const panel = page.getByTestId('import-export-panel');
      await expect(panel).toBeVisible();
      const box = await panel.boundingBox();
      // The old fixed height was 36rem (576 px).
      expect(box?.height ?? 9999).toBeLessThan(560);
      await expectNoSidewaysScroll(page);
      await panel.screenshot({
        path: `${process.env['SHOT_DIR'] ?? 'test-results'}/import-${width}.png`,
      });
    });

    test('dictionary install card fits and keeps Korean words whole', async ({ page }) => {
      await page.goto(`/?device=miscdict${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page
        .getByRole('button', { name: 'Library', exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await page.getByTestId('browse-tab-dictionary').click();
      const card = page.getByTestId('dict-quick-install');
      await expect(card).toBeVisible({ timeout: 10_000 });
      await expectNoSidewaysScroll(page);
      await expectInsideViewport(page, '[data-testid^="dict-quick-install-"]', width);
      await expect(card.locator('.break-keep').first()).toHaveCSS('word-break', 'keep-all');
      await card.screenshot({
        path: `${process.env['SHOT_DIR'] ?? 'test-results'}/dict-${width}.png`,
      });
    });
  });
}

test.describe('768 px tablet', () => {
  test.use({ viewport: { width: 768, height: 800 } });

  test('Library search is left-aligned with the title, not pushed right', async ({ page }) => {
    await page.goto('/?device=miscsearch768');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page
      .getByRole('button', { name: 'Library', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await expect(page.getByTestId('browse-state-filter')).toBeVisible();
    const title = await page.locator('h1').boundingBox();
    const search = await page.getByLabel('Search notes by text or tag').boundingBox();
    // The toolbar wraps under the title at this width: its first row starts at the title's edge.
    expect(search?.y ?? 0).toBeGreaterThan(title?.y ?? 0);
    expect(Math.abs((search?.x ?? 999) - (title?.x ?? 0))).toBeLessThanOrEqual(1);
  });
});
