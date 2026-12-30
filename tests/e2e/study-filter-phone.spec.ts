import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { pressInStudyMenu } from './helpers/study-menu.ts';
import { keepSettingsOpen } from './helpers/settings.ts';

test.beforeEach(({ context }) => keepSettingsOpen(context));

/**
 * A real touch drag (CDP touch events), held still for 300 ms of event time before lifting so it
 * ends without a fling: a fling still running swallows the next tap. The timestamps (seconds) set
 * the pace Chromium's velocity tracker sees; sent back to back, the hold would look instant.
 */
async function touchDrag(cdp: CDPSession, x: number, y: number, dy: number): Promise<void> {
  const t0 = Date.now() / 1000;
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    timestamp: number,
    touchPoints: Array<{ x: number; y: number }>,
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp });
  await send('touchStart', t0, [{ x, y }]);
  for (let i = 1; i <= 10; i++)
    await send('touchMove', t0 + 0.016 * i, [{ x, y: y + (dy * i) / 10 }]);
  for (let i = 1; i <= 6; i++) await send('touchMove', t0 + 0.16 + 0.05 * i, [{ x, y: y + dy }]);
  await send('touchEnd', t0 + 0.5, []);
}

const mainScrollTop = (page: Page) =>
  page.evaluate(() => document.querySelector('main')?.scrollTop ?? 0);

test.describe('Study filter panel on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('the open panel owns the screen: no squished card, it scrolls by touch, and closing brings the card back', async ({
    page,
  }) => {
    await page.goto('/?device=filterphone');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    const initialNew = await page.getByTestId('count-new').textContent();
    const cdp = await page.context().newCDPSession(page);

    for (let round = 0; round < 3; round++) {
      await pressInStudyMenu(page, 'study-filter-btn');
      await expect(page.getByTestId('study-filter-panel')).toBeVisible();
      // The card is hidden under the panel, kept so a half-typed answer survives (its swipe area
      // used to block scrolling there).
      await expect(page.getByTestId('study-card')).toBeHidden();
      await expect(page.getByTestId('rating-bar')).toBeHidden();

      // A drag in the lower half scrolls the panel up to its last section, and rates nothing.
      await touchDrag(cdp, 180, 650, -400);
      await expect.poll(() => mainScrollTop(page)).toBeGreaterThan(0);
      await expect(page.getByTestId('study-sets')).toBeInViewport();
      await touchDrag(cdp, 180, 250, 450);
      await expect.poll(() => mainScrollTop(page)).toBe(0);
      await expect(page.getByTestId('count-new')).toHaveText(initialNew ?? '');

      await page.getByTestId('study-filter-close').tap();
      await expect(page.getByTestId('study-filter-panel')).toHaveCount(0);
      await expect(page.getByTestId('study-card')).toBeVisible();
    }
  });
});

test.describe('Study header and Filter panel at 320 px', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });

  test('the deck name, tags and state chips at once, and no sideways overflow', async ({
    page,
  }) => {
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    await page.goto('/?device=filter320');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.getByTestId('study-deck-name')).toHaveText('All decks');
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    await expect(page.getByTestId('study-deck-name')).toHaveText('Korean Core + Hanja');
    expect(await overflow()).toBeLessThanOrEqual(0);

    await pressInStudyMenu(page, 'study-filter-btn');
    const panel = page.getByTestId('study-filter-panel');
    await expect(panel.getByRole('heading', { name: 'Filter', exact: true })).toBeVisible();
    await expect(panel).not.toContainText('Study this filter');
    await expect(page.getByTestId('study-filter-category-option-hanja')).toBeAttached();
    await expect(page.getByTestId('study-filter-start-custom')).toHaveCount(0);
    await page.getByTestId('study-filter-state-new').tap();
    await expect(page.getByTestId('study-filter-start-custom')).toHaveText(/^Study \d+ due$/);
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
});

test.describe('Hidden rating buttons', () => {
  test('swipes, number keys and "Show ratings" still rate when Settings hides the buttons', async ({
    page,
  }) => {
    await page.goto('/?device=hideratings');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    const toggle = page.getByTestId('hide-rating-buttons-toggle');
    await expect(toggle).not.toBeChecked();
    await toggle.check();

    await page.getByRole('button', { name: 'Study' }).first().click();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    const count = page.getByTestId('count-new');
    const initialNew = Number(await count.textContent());
    expect(initialNew).toBeGreaterThanOrEqual(3);

    // Reveal: a one-line swipe hint replaces the buttons.
    await page.keyboard.press('Space');
    await expect(page.getByTestId('rating-swipe-hint')).toContainText(
      'Swipe ← Good · ↓ Again · ↑ Easy · → Back',
    );
    await expect(page.getByTestId('rating-bar')).toBeHidden();

    // Number key 2 rates Good.
    await page.keyboard.press('2');
    await expect(count).toHaveText(String(initialNew - 1));

    // A swipe left rates Good.
    await page.keyboard.press('Space');
    await expect(page.getByTestId('rating-swipe-hint')).toBeVisible();
    const box = await page.getByTestId('study-card').boundingBox();
    if (!box) throw new Error('no study card');
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.5, { steps: 6 });
    await page.mouse.up();
    await expect(count).toHaveText(String(initialNew - 2));

    // "Show ratings" brings the buttons back for this card only.
    await page.keyboard.press('Space');
    await page.getByTestId('show-ratings').click();
    await page.getByTestId('rate-good').click();
    await expect(count).toHaveText(String(initialNew - 3));
    await page.keyboard.press('Space');
    await expect(page.getByTestId('rating-swipe-hint')).toBeVisible();
    await expect(page.getByTestId('rating-bar')).toBeHidden();
  });
});
