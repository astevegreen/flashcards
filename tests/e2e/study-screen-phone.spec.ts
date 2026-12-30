import { expect, test, type Page } from '@playwright/test';
import { storedPayloads } from './helpers/stored-events.ts';
import { pressInStudyMenu } from './helpers/study-menu.ts';
import { chooseDirection, openDeckOptions } from './helpers/library.ts';

/**
 * The Study screen on phones (owner, 8 Dec 2026): the header is one slim row
 * (deck, cards left, ⋯) and the ⋯ menu holds everything else (owner, 27 Dec 2026); in short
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

    test('one slim header row; everything else is in the ⋯ menu, which fits the screen', async ({
      page,
    }) => {
      await page.goto(`/?device=header${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page.getByLabel('Select deck to study').selectOption({ label: KOREAN });

      const more = page.getByTestId('study-more-menu-btn');
      const row = [page.getByTestId('study-deck-name'), page.getByTestId('study-left'), more];
      const boxes = [];
      for (const control of row) {
        const box = await control.boundingBox();
        if (!box) throw new Error('header controls not laid out');
        boxes.push(box);
      }
      const middles = boxes.map((b) => b.y + b.height / 2);
      expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(12);
      const last = boxes.at(-1);
      expect((last?.x ?? width) + (last?.width ?? width)).toBeLessThanOrEqual(width);
      await expect(page.getByTestId('study-left')).toHaveText('4 left');
      expect(await overflow(page)).toBeLessThanOrEqual(0);

      await more.tap();
      await expect(page.getByTestId('study-counts')).toHaveText('4 new · 0 learning · 0 due');
      await expect(page.getByTestId('study-card-label')).toContainText(KOREAN);
      for (const id of ['study-options-btn', 'study-filter-btn', 'study-edit', 'study-ruby']) {
        await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
      }
      await page.getByTestId('study-edit').tap();
      await expect(page.locator('dialog[open]')).toBeVisible();
    });

    test('a running filter stays on the row as a chip, with the deck and the ⋯ menu', async ({
      page,
    }) => {
      await page.goto(`/?device=headerchip${width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page.getByLabel('Select deck to study').selectOption({ label: KOREAN });
      await pressInStudyMenu(page, 'study-options-btn');
      await page.getByTestId('study-method-practice').check();
      await page.getByTestId('study-options-done').click();
      await expect(page.getByTestId('study-more-menu')).toBeHidden();
      for (const id of ['study-deck-name', 'study-filter-clear', 'study-left']) {
        await expect(page.getByTestId(id)).toBeInViewport({ ratio: 1 });
      }
      await expect(page.getByTestId('study-more-menu-btn')).toBeInViewport({ ratio: 1 });
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      await page.getByTestId('study-filter-clear').tap();
      await expect(page.getByTestId('study-filter-chip')).toHaveCount(0);
    });
  });
}

test.describe('The ⋯ menu by keyboard', () => {
  test('Tab reaches ⋯, Enter opens it, Tab reaches its items, Escape closes it', async ({
    page,
  }) => {
    await page.goto('/?device=morekeys');
    await expect(page.getByTestId('study-card')).toBeVisible();
    const more = page.getByTestId('study-more-menu-btn');
    const menu = page.getByTestId('study-more-menu');
    await page.getByLabel('Select deck to study').focus();
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible();
    for (const id of ['study-options-btn', 'study-filter-btn', 'study-edit']) {
      await page.keyboard.press('Tab');
      await expect(page.getByTestId(id)).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    // Focus does not stay on ⋯, so Space reveals the card instead of opening the menu again.
    await expect(more).not.toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('card-back')).toBeVisible();
    await expect(menu).toBeHidden();
  });

  test('Undo and Redo in the menu go back a card and return', async ({ page }) => {
    await page.goto('/?device=moreundo');
    await expect(page.getByTestId('study-card')).toBeVisible();
    const left = page.getByTestId('count-new');
    const before = Number(await left.textContent());
    await expect(page.getByTestId('study-undo')).toHaveCount(0);
    await page.keyboard.press('Space');
    await page.keyboard.press('2');
    await expect(left).toHaveText(String(before - 1));
    await pressInStudyMenu(page, 'study-undo');
    await expect(left).toHaveText(String(before));
    await pressInStudyMenu(page, 'study-redo');
    await expect(left).toHaveText(String(before - 1));
    // The menu gave focus back to the page, so Space reveals the next card.
    await page.keyboard.press('Space');
    await expect(page.getByTestId('card-back')).toBeVisible();
  });
});

test.describe('Short landscape phone (844 × 390)', () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test('the ⋯ menu stays on screen with the study options open, and scrolls to its last item', async ({
    page,
  }) => {
    await page.goto('/?device=landscapemenu');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: KOREAN });
    await pressInStudyMenu(page, 'study-options-btn');
    await expect(page.getByTestId('study-options-done')).toBeAttached();
    const menu = page.getByTestId('study-more-menu');
    const expectOnScreen = async () => {
      const box = await menu.boundingBox();
      if (!box) throw new Error('menu not laid out');
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(390);
      const last = menu.getByRole('button').last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
    };
    await expectOnScreen();
    // Browsers with Popover but no anchor positioning (iOS 17 to 25) fall back to the plain cap.
    await menu.evaluate((el) => {
      el.style.cssText =
        'position-area: none; inset: 0; margin: auto; max-height: calc(100dvh - 8rem)';
    });
    await expectOnScreen();

    // The next opening starts with the options closed.
    await page.keyboard.press('Escape');
    await page.getByTestId('study-more-menu-btn').tap();
    await expect(menu).toBeVisible();
    await expect(page.getByTestId('study-options-panel')).toBeHidden();
  });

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
    await openDeckOptions(row);
    const addForm = row.locator('[data-testid^="add-layout-form-"]');
    await addForm.getByLabel('Answer mode').selectOption('listen');
    await addForm.getByLabel('Layout label').fill('ListenJA');
    await addForm.getByLabel('Prompt field').selectOption('word');
    await addForm.locator('[data-testid^="add-layout-submit-"]').click();
    await chooseDirection(row, 'other');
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
