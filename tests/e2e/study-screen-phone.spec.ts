import { expect, test, type Page } from '@playwright/test';
import { storedPayloads } from './helpers/stored-events.ts';

/**
 * The Study screen on phones (owner, 8 Dec 2026): below 400 px Edit moves into a ⋯ menu so the
 * header's first row stays on one line; touch devices read words on the count chips; in short
 * landscape the card is centred while the rating column is empty; a first-use hint explains
 * "Reveal more"; the Listen prompt keeps its buttons inside the card at 320 px; and a session
 * shows one ask at most: the swipe guide on the device's first study session (owner, 9 Dec 2026),
 * then the sync prompt, standing in for "All caught up".
 */

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const KOREAN = 'Korean Core + Hanja';

for (const width of [320, 360, 390]) {
  test.describe(`Study header at ${width} px`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true });

    test('one header row with a ⋯ menu for Edit, words on the counts, no sideways overflow', async ({
      page,
    }) => {
      await page.goto(`/?device=header${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page.getByLabel('Select deck to study').selectOption({ label: KOREAN });

      const more = page.getByTestId('study-more-menu-btn');
      await expect(more).toBeVisible();
      await expect(page.getByTestId('study-edit')).toBeHidden();
      // The ⋯ button shares the first row with the deck picker and Filter (Edit wrapped to a
      // second row at 320 px).
      const deckBox = await page.getByText('Study deck ▾').boundingBox();
      const filterBox = await page.getByTestId('study-filter-btn').boundingBox();
      const moreBox = await more.boundingBox();
      if (!deckBox || !filterBox || !moreBox) throw new Error('header controls not laid out');
      const middle = (b: { y: number; height: number }) => b.y + b.height / 2;
      expect(Math.abs(middle(deckBox) - middle(moreBox))).toBeLessThan(12);
      expect(Math.abs(middle(filterBox) - middle(moreBox))).toBeLessThan(12);
      expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(width);

      const counts = page.getByTestId('study-counts');
      for (const word of ['new', 'learning', 'due']) await expect(counts).toContainText(` ${word}`);
      await expect(page.getByTestId('count-new')).toHaveText(/^\d+$/);
      expect(await overflow(page)).toBeLessThanOrEqual(0);

      await more.tap();
      await page.getByTestId('study-more-edit').tap();
      await expect(page.locator('dialog[open]')).toBeVisible();
    });
  });
}

test.describe('The ⋯ menu by keyboard (360 px)', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('Tab reaches ⋯, Enter opens it, Tab reaches Edit note, Escape closes it', async ({
    page,
  }) => {
    await page.goto('/?device=morekeys');
    await expect(page.getByTestId('study-card')).toBeVisible();
    const more = page.getByTestId('study-more-menu-btn');
    const menu = page.getByTestId('study-more-menu');
    await page.getByTestId('study-options-btn').focus();
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('study-more-edit')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });
});

test.describe('Study header on a PC', () => {
  test('keeps Edit in the header and the bare coloured counts', async ({ page }) => {
    await page.goto('/?device=headerpc');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.getByTestId('study-edit')).toBeVisible();
    await expect(page.getByTestId('study-more-menu-btn')).toBeHidden();
    await expect(page.getByTestId('study-counts')).not.toContainText(/new|learning|due/);
  });
});

test.describe('Short landscape phone (844 × 390)', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test('the card is centred before the reveal, and the ratings sit beside it after', async ({
    page,
  }) => {
    await page.goto('/?device=landscape');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: KOREAN });
    const header = await page.locator('main[data-tab="study"] > section > header').boundingBox();
    const front = await page.getByTestId('study-card').boundingBox();
    if (!header || !front) throw new Error('study screen not laid out');
    // The empty rating column takes no width: the card spans the header's width, both edges.
    expect(Math.abs(front.x - header.x)).toBeLessThan(4);
    expect(Math.abs(front.x + front.width - (header.x + header.width))).toBeLessThan(4);

    await page.keyboard.press('Space');
    const bar = page.getByTestId('rating-bar');
    await expect(bar).toBeVisible();
    const revealed = await page.getByTestId('study-card').boundingBox();
    const barBox = await bar.boundingBox();
    if (!revealed || !barBox) throw new Error('ratings not laid out');
    expect(barBox.x).toBeGreaterThanOrEqual(revealed.x + revealed.width - 1);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('"Reveal more" first-use hint', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('shows once under the button, goes when dismissed, and stays gone after a reload', async ({
    page,
  }) => {
    await page.goto('/?device=revealhint');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: KOREAN });
    await page.keyboard.press('Space');
    await expect(page.getByTestId('reveal-more-button')).toBeVisible();
    const hint = page.getByTestId('reveal-more-hint');
    await expect(hint).toHaveText(/Shows the next part of the card/);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.getByTestId('reveal-more-hint-dismiss').tap();
    await expect(hint).toHaveCount(0);
    await expect(page.getByTestId('reveal-more-button')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: KOREAN });
    await page.keyboard.press('Space');
    await expect(page.getByTestId('reveal-more-button')).toBeVisible();
    await expect(hint).toHaveCount(0);
  });
});

test.describe('Listen prompt at 320 px', () => {
  test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

  test('the Slow button sits inside the card, clear of its border', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('flash.advancedFeatures', '1'));
    await page.goto('/?device=listen320');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Decks' }).first().click();
    const row = page.locator('[data-testid^="deck-row-"]', { hasText: 'Japanese Essentials (JA)' });
    await row.getByRole('button', { name: 'Options' }).click();
    const addForm = row.locator('[data-testid^="add-layout-form-"]');
    await addForm.getByLabel('Answer mode').selectOption('listen');
    await addForm.getByLabel('Layout label').fill('ListenJA');
    await addForm.getByLabel('Prompt field').selectOption('word');
    await addForm.locator('[data-testid^="add-layout-submit-"]').click();
    await row.getByLabel('Study direction').selectOption('other');
    await row.getByRole('button', { name: 'Study' }).click();
    await expect(page.getByTestId('listen-prompt')).toBeVisible();

    // As the card first shows (its body not scrolled), the Slow button is inside the card's
    // visible body, clear of the card's bottom border. Relative positions only: CI's Linux fonts
    // are taller than Windows'.
    const body = page.getByTestId('study-card-body');
    expect(await body.evaluate((el) => el.scrollTop)).toBe(0);
    const slow = await page.getByTestId('listen-slow-btn').boundingBox();
    const bodyBox = await body.boundingBox();
    const card = await page.getByTestId('study-card').boundingBox();
    if (!slow || !bodyBox || !card) throw new Error('listen prompt not laid out');
    const slowBottom = slow.y + slow.height;
    expect(slow.y).toBeGreaterThanOrEqual(bodyBox.y);
    expect(slowBottom).toBeLessThanOrEqual(bodyBox.y + bodyBox.height);
    expect(card.y + card.height - slowBottom).toBeGreaterThanOrEqual(8);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('One ask per session on a touch phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the swipe guide takes the first study session; the sync prompt takes the next one, instead of "All caught up"', async ({
    page,
  }) => {
    // The production preview without `?device=`: no sync provider, so the prompt is still owed.
    await page.goto('/');
    await page.getByTestId('onboarding-language-ko').click();
    await expect(page.getByTestId('study-card')).toBeVisible();
    const prompt = page.getByTestId('onboarding-sync-prompt');
    const card = page.getByTestId('study-card');
    const swipeGuide = page.getByTestId('swipe-guide');

    // The device's first study session: the swipe guide goes first. One card, then a relaunch.
    await expect(swipeGuide).toBeVisible();
    await page.keyboard.press('Space');
    await page.getByTestId('rate-easy').tap();
    await expect
      .poll(async () => (await storedPayloads(page, 'flashcards-db', 'ReviewRecorded')).length)
      .toBe(1);
    await page.reload();

    // A later session: the guide (never dismissed) waits, and the sync prompt takes the session.
    await expect(card).toBeVisible();
    for (let i = 0; i < 40; i++) {
      await expect(prompt.or(card).first()).toBeVisible();
      if (await prompt.isVisible()) break;
      await expect(swipeGuide).toHaveCount(0);
      await page.keyboard.press('Space');
      await page.getByTestId('rate-easy').tap();
    }
    await expect(prompt).toBeVisible();
    await expect(page.getByRole('heading', { name: 'All caught up for today!' })).toHaveCount(0);
    await prompt.getByTestId('onboarding-sync-dismiss').tap();
    await expect(page.getByRole('heading', { name: 'All caught up for today!' })).toBeVisible();
  });
});
