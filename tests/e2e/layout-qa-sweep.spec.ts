import { expect, test, type Page } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';

/**
 * Layout bugs found by the viewport QA sweep (320 to 1920 px, wave 6 follow-up):
 * - Library (Browse) toolbar from 640 px up: the filters must wrap inside the row, not push the page
 *   sideways (768 px tablet portrait overflowed by 253 px, 844 px landscape phone by 17 px).
 * - Typed answer on a 320 px phone: the Check button must stay inside the card.
 * - Deck Options "Layouts: optional cards" on a 320 px phone: layout names must show in full.
 */

async function openLibraryTab(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: 'Library', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByTestId('browse-state-filter')).toBeVisible();
}

async function openKoreanOptions(page: Page) {
  await page.getByRole('button', { name: 'Decks' }).filter({ visible: true }).first().click();
  const row = page.locator('[data-testid^="deck-row-"]', { hasText: 'Korean Core + Hanja' });
  await row.getByRole('button', { name: 'Options' }).click();
  return row;
}

const TOOLBAR_SIZES = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 640, height: 900 },
  { width: 768, height: 1024 },
  { width: 844, height: 390 },
  { width: 1024, height: 768 },
] as const;

for (const viewport of TOOLBAR_SIZES) {
  test.describe(`Library toolbar at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test('wraps inside the page: no sideways scroll, every filter on screen', async ({ page }) => {
      await page.goto(`/?device=browsebar${viewport.width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await openLibraryTab(page);

      const overflow = await page.evaluate(
        () => (document.scrollingElement ?? document.documentElement).scrollWidth - innerWidth,
      );
      expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(1);

      // The two filters are named in words, and the words fit on screen.
      for (const id of ['browse-deck-filter-label', 'browse-state-filter-label']) {
        await expect(page.getByTestId(id)).toBeVisible();
        const label = await page.getByTestId(id).boundingBox();
        expect((label?.x ?? 0) + (label?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
      }

      for (const control of [
        page.getByLabel('Search notes by text or tag'),
        page.getByLabel('Filter by deck'),
        page.getByTestId('browse-state-filter'),
        page.getByTestId('needs-review-filter'),
      ]) {
        const box = await control.boundingBox();
        expect(box).toBeTruthy();
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
      }

      // The controls never sit on top of the title and mode switcher.
      const header = await page.getByRole('tablist', { name: 'Library mode' }).boundingBox();
      const search = await page.getByLabel('Search notes by text or tag').boundingBox();
      const deck = await page.getByLabel('Filter by deck').boundingBox();
      expect(header && search && deck).toBeTruthy();
      for (const box of [search, deck]) {
        if (!header || !box) continue;
        const overlapX =
          Math.min(header.x + header.width, box.x + box.width) - Math.max(header.x, box.x);
        const overlapY =
          Math.min(header.y + header.height, box.y + box.height) - Math.max(header.y, box.y);
        expect(overlapX > 1 && overlapY > 1, 'filter overlaps the Library header').toBe(false);
      }
    });
  });
}

for (const width of [320, 390, 486, 768]) {
  test.describe(`Decks list at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('every deck name shows in full beside or above its buttons', async ({ page }) => {
      await page.goto(`/?device=decknames${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page.getByRole('button', { name: 'Decks' }).filter({ visible: true }).first().click();
      const names = page.locator('[data-testid^="deck-name-"]');
      await expect(names.first()).toBeVisible();
      for (const name of await names.all()) {
        const label = (await name.textContent()) ?? '';
        expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth), label).toBe(true);
        // The buttons squeezed the name column to "Kor…" (about 70 px) on a phone.
        const testId = (await name.getAttribute('data-testid')) ?? '';
        const column = await page
          .getByTestId(testId.replace('deck-name-', 'deck-info-'))
          .boundingBox();
        expect(column?.width ?? 0, label).toBeGreaterThan(180);
      }
      const overflow = await page.evaluate(
        () => (document.scrollingElement ?? document.documentElement).scrollWidth - innerWidth,
      );
      expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(1);
    });
  });
}

test.beforeEach(({ context }) => keepSettingsOpen(context));

test.describe('320 px phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });

  /** Adds a word -> meaning layout in `mode` to the Korean deck and studies it alone. */
  async function studyKoreanIn(page: Page, mode: 'typed' | 'choice'): Promise<void> {
    await page.goto(`/?device=${mode}320`);
    await expect(page.getByTestId('study-card')).toBeVisible();
    const row = await openKoreanOptions(page);
    const form = row.locator('[data-testid^="add-layout-form-"]');
    await form.getByLabel('Answer mode').selectOption(mode);
    await form.getByLabel('Layout label').fill(`${mode}320`);
    await form.getByLabel('Prompt field').selectOption('word');
    await form.getByLabel('Answer field').selectOption('meaning');
    await form.locator('[data-testid^="add-layout-submit-"]').click();
    await row.getByLabel('Study direction').selectOption('other');
    await row.getByRole('button', { name: 'Study' }).click();
    await expect(page.getByTestId('study-card')).toHaveAttribute('data-answer-mode', mode);
  }

  test('choice: all four options show above Show Answer without scrolling', async ({ page }) => {
    await studyKoreanIn(page, 'choice');
    const body = page.getByTestId('study-card-body');
    await expect(page.getByTestId('choice-option-4')).toBeVisible();
    const bodyBox = await body.boundingBox();
    expect(bodyBox).toBeTruthy();
    for (let i = 1; i <= 4; i++) {
      const box = await page.getByTestId(`choice-option-${i}`).boundingBox();
      expect(box, `option ${i}`).toBeTruthy();
      if (!box || !bodyBox) continue;
      // Inside the card body's visible area (the first-run swipe tip is still on screen).
      expect(box.y + box.height, `option ${i} bottom`).toBeLessThanOrEqual(
        bodyBox.y + bodyBox.height + 1,
      );
      // Compact rows keep the 44 px touch target.
      expect(box.height, `option ${i} height`).toBeGreaterThanOrEqual(44);
    }
    // Words wrap whole: no option text overflows its button.
    for (let i = 1; i <= 4; i++) {
      const fits = await page
        .getByTestId(`choice-option-${i}`)
        .evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(fits, `option ${i} text fits`).toBe(true);
    }
  });

  for (const size of [
    { width: 320, height: 640 },
    { width: 390, height: 680 },
  ]) {
    test(`choice: a very long meaning clamps to two lines at ${size.width} px, no sideways scroll`, async ({
      page,
    }) => {
      await studyKoreanIn(page, 'choice');
      await page.setViewportSize(size);
      await expect(page.getByTestId('choice-option-4')).toBeVisible();
      // Stand in for a long meaning without building a note: swap the text in place.
      const long = 'a very long meaning that goes on and on '.repeat(6).trim();
      await page.getByTestId('choice-text-1').evaluate((el, text) => {
        el.textContent = text;
      }, long);
      const body = await page.getByTestId('study-card-body').boundingBox();
      for (let i = 1; i <= 4; i++) {
        const box = await page.getByTestId(`choice-option-${i}`).boundingBox();
        expect(box, `option ${i}`).toBeTruthy();
        if (!box || !body) continue;
        expect(box.y + box.height, `option ${i} bottom`).toBeLessThanOrEqual(
          body.y + body.height + 1,
        );
      }
      // Two lines of 13 px text plus padding: well under three lines' worth.
      const first = await page.getByTestId('choice-option-1').boundingBox();
      expect(first?.height ?? 0).toBeLessThan(70);
      const overflow = await page.evaluate(
        () => (document.scrollingElement ?? document.documentElement).scrollWidth - innerWidth,
      );
      expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(1);
    });
  }

  test('typed answer: the Check button stays inside the card', async ({ page }) => {
    await studyKoreanIn(page, 'typed');

    const card = page.getByTestId('study-card');
    const check = page.getByTestId('typed-answer-submit');
    await expect(check).toBeVisible();
    const cardBox = await card.boundingBox();
    const checkBox = await check.boundingBox();
    expect(cardBox && checkBox).toBeTruthy();
    if (cardBox && checkBox) {
      expect(checkBox.x + checkBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    }
    // The whole label shows, not a clipped "Chec".
    expect(await check.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test('Dictionary: a result’s definitions use the card’s full width', async ({ page }) => {
    await page.goto('/?device=dict320');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).filter({ visible: true }).first().click();
    await page.getByTestId('pack-install-btn-dict-krdict').click();
    await expect(page.getByTestId('pack-installed-badge-dict-krdict')).toBeVisible({
      timeout: 10_000,
    });
    await openLibraryTab(page);
    await page.getByTestId('browse-tab-dictionary').click();
    await page.getByTestId('dictionary-search-input').fill('ㅎㄱ');
    const entry = page.getByTestId('dictionary-results').getByTestId('dict-entry-한국').first();
    await expect(entry).toBeVisible({ timeout: 5_000 });

    const entryBox = await entry.boundingBox();
    const bodyBox = await entry.getByTestId('dict-entry-body-한국').boundingBox();
    expect(entryBox && bodyBox).toBeTruthy();
    // Beside the "+ Add to Deck" button the senses got about half the card.
    if (entryBox && bodyBox) expect(bodyBox.width).toBeGreaterThan(entryBox.width * 0.8);
  });

  test('Deck Options: optional-card rows show each layout name in full', async ({ page }) => {
    await page.goto('/?device=optional320');
    await expect(page.getByTestId('study-card')).toBeVisible();
    const row = await openKoreanOptions(page);
    const names = row.locator('[data-testid^="layout-required-field-name-"]');
    await expect(names.first()).toBeVisible();
    await expect(names).toHaveText(['Recognition (flip)', 'Production (flip)']);
    for (const name of await names.all()) {
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      // Wide enough to read: the one-line row squeezed it to a single letter and an ellipsis.
      expect((await name.boundingBox())?.width ?? 0).toBeGreaterThan(60);
    }
  });
});
