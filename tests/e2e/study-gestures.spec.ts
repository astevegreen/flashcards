import { expect, test, type Locator, type Page } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';

async function dragCard(
  page: Page,
  card: Locator,
  from: { xFrac: number; yFrac: number },
  to: { xFrac: number; yFrac: number },
  /** The badge text mid-drag; `null` asserts no badge (a swipe set to Nothing). */
  expectedIntentLabel?: string | null,
) {
  const box = await card.boundingBox();
  expect(box).toBeTruthy();
  if (!box) return;
  const startX = box.x + box.width * from.xFrac;
  const startY = box.y + box.height * from.yFrac;
  const endX = box.x + box.width * to.xFrac;
  const endY = box.y + box.height * to.yFrac;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 6 });
  if (expectedIntentLabel) {
    await expect(page.getByTestId('swipe-intent-badge')).toHaveText(expectedIntentLabel);
  } else if (expectedIntentLabel === null) {
    await expect(page.getByTestId('swipe-intent-badge')).toHaveCount(0);
  }
  await page.mouse.up();
}

async function setSwipeAction(page: Page, direction: string, action: string) {
  await page.getByLabel(`Swipe ${direction}`, { exact: true }).selectOption(action);
}

test.beforeEach(({ context }) => keepSettingsOpen(context));

test.describe('Study gestures, reveal cycling, and third-side layout', () => {
  test('swipe directions (left=Good, down=Again, up=Easy, right=Undo) work from front and back', async ({
    page,
  }) => {
    await page.goto('/?device=gestures1');
    const card = page.getByTestId('study-card');
    await expect(card).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    const firstWord = await page.getByTestId('front-field-word').textContent();
    expect(firstWord).toBeTruthy();

    const initialNew = Number(await page.getByTestId('count-new').textContent());
    expect(initialNew).toBeGreaterThanOrEqual(3);

    // Non-overflowing card sets touch-action: none so vertical drags are never cancelled on Android.
    const body = page.getByTestId('study-card-body');
    await expect(body).toHaveAttribute('data-overflowing', 'false');
    const touchAction = await body.evaluate((el) => getComputedStyle(el).touchAction);
    expect(touchAction).toBe('none');

    // Swipe RIGHT when nothing to undo: shows "Back" intent, then no-ops (count & word unchanged).
    await dragCard(page, card, { xFrac: 0.2, yFrac: 0.5 }, { xFrac: 0.85, yFrac: 0.5 }, 'Back');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew));
    await expect(page.getByTestId('front-field-word')).toHaveText(firstWord ?? '');

    // Swipe LEFT on FRONT (unrevealed) -> shows "Good" intent and rates immediately.
    await expect(page.getByTestId('card-back')).toHaveCount(0);
    await dragCard(page, card, { xFrac: 0.85, yFrac: 0.5 }, { xFrac: 0.15, yFrac: 0.5 }, 'Good');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew - 1));
    await expect(page.getByTestId('front-field-word')).not.toHaveText(firstWord ?? '');

    // Swipe RIGHT -> Undo (returns to previous card).
    await dragCard(page, card, { xFrac: 0.2, yFrac: 0.5 }, { xFrac: 0.85, yFrac: 0.5 }, 'Back');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew));
    await expect(page.getByTestId('front-field-word')).toHaveText(firstWord ?? '');

    // Swipe DOWN -> shows "Again" intent and rates Again from front.
    await dragCard(page, card, { xFrac: 0.5, yFrac: 0.2 }, { xFrac: 0.5, yFrac: 0.85 }, 'Again');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew - 1));
    await expect(page.getByTestId('front-field-word')).not.toHaveText(firstWord ?? '');

    // Swipe RIGHT -> Undo Again.
    await dragCard(page, card, { xFrac: 0.2, yFrac: 0.5 }, { xFrac: 0.85, yFrac: 0.5 }, 'Back');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew));
    await expect(page.getByTestId('front-field-word')).toHaveText(firstWord ?? '');

    // Swipe UP -> shows "Easy" intent and rates directly from front.
    await dragCard(page, card, { xFrac: 0.5, yFrac: 0.85 }, { xFrac: 0.5, yFrac: 0.15 }, 'Easy');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew - 1));
  });

  test('Settings › Swipe actions changes what each swipe does, and Reset brings the default back', async ({
    page,
  }) => {
    await page.goto('/?device=gestures4');
    await expect(page.getByTestId('study-card')).toBeVisible();

    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.getByTestId('swipe-actions-reset')).toBeDisabled();
    await setSwipeAction(page, 'left', 'again');
    await setSwipeAction(page, 'up', 'none');
    await expect(page.getByTestId('swipe-actions-reset')).toBeEnabled();

    await page.getByRole('button', { name: 'Study' }).first().click();
    const card = page.getByTestId('study-card');
    await expect(card).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    const firstWord = await page.getByTestId('front-field-word').textContent();
    const initialNew = Number(await page.getByTestId('count-new').textContent());

    // Swipe UP is set to Nothing: no badge, no rating.
    await dragCard(page, card, { xFrac: 0.5, yFrac: 0.85 }, { xFrac: 0.5, yFrac: 0.15 }, null);
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew));
    await expect(page.getByTestId('front-field-word')).toHaveText(firstWord ?? '');

    // Swipe LEFT now rates Again; swipe RIGHT still goes back a card.
    await dragCard(page, card, { xFrac: 0.85, yFrac: 0.5 }, { xFrac: 0.15, yFrac: 0.5 }, 'Again');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew - 1));
    await expect(page.getByTestId('front-field-word')).not.toHaveText(firstWord ?? '');
    await dragCard(page, card, { xFrac: 0.2, yFrac: 0.5 }, { xFrac: 0.85, yFrac: 0.5 }, 'Back');
    await expect(page.getByTestId('front-field-word')).toHaveText(firstWord ?? '');

    // Reset to default: swipe LEFT is Good again.
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByTestId('swipe-actions-reset').click();
    await expect(page.getByLabel('Swipe left', { exact: true })).toHaveValue('good');
    await expect(page.getByLabel('Swipe up', { exact: true })).toHaveValue('easy');
    await expect(page.getByTestId('swipe-actions-reset')).toBeDisabled();
    await page.getByRole('button', { name: 'Study' }).first().click();
    await expect(card).toBeVisible();
    await dragCard(page, card, { xFrac: 0.85, yFrac: 0.5 }, { xFrac: 0.15, yFrac: 0.5 }, 'Good');
  });

  test('tap and Space cycle through reveal steps and open the third-side extras panel', async ({
    page,
  }) => {
    await page.goto('/?device=gestures2');
    const card = page.getByTestId('study-card');
    await expect(card).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    await expect(page.getByTestId('front-field-word')).toBeVisible();

    const body = page.getByTestId('study-card-body');
    const hint = page.getByTestId('card-reveal-hint');

    // Front (step 0)
    await expect(body).toHaveAttribute('data-revealed', 'false');
    await expect(body).toHaveAttribute('data-extras-open', 'false');
    await expect(hint).toHaveText('Tap card or press Space to reveal');

    // Tap 1 -> step 1 (answer revealed, more steps remain)
    await card.click();
    await expect(body).toHaveAttribute('data-revealed', 'true');
    await expect(body).toHaveAttribute('data-extras-open', 'false');
    await expect(page.getByTestId('card-back')).toBeVisible();
    await expect(hint).toHaveText('Tap for more •••');
    await expect(page.getByTestId('card-extras-panel')).toHaveCount(0);

    // Tap 2 -> step 2 (final step: third-side extras panel opens, prompt moves to top)
    await card.click();
    await expect(body).toHaveAttribute('data-extras-open', 'true');
    await expect(page.getByTestId('card-extras-panel')).toBeVisible();
    await expect(hint).toHaveText('Tap to flip back');

    // Tap 3 -> back to the front (step 0); the rating buttons stay, no Show Answer.
    await card.click();
    await expect(body).toHaveAttribute('data-revealed', 'false');
    await expect(page.getByTestId('card-back')).toHaveCount(0);
    await expect(page.getByTestId('card-extras-panel')).toHaveCount(0);
    await expect(hint).toHaveText('Tap card or press Space to flip');
    await expect(page.getByTestId('rating-bar')).toBeVisible();
    await expect(page.getByTestId('reveal-button')).toHaveCount(0);

    // Space keeps flipping round: step 1 -> step 2 -> front -> step 1.
    await page.keyboard.press('Space');
    await expect(body).toHaveAttribute('data-revealed', 'true');
    await expect(body).toHaveAttribute('data-extras-open', 'false');
    await page.keyboard.press('Space');
    await expect(body).toHaveAttribute('data-extras-open', 'true');
    await expect(page.getByTestId('card-extras-panel')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(body).toHaveAttribute('data-revealed', 'false');
    await page.keyboard.press('Space');
    await expect(body).toHaveAttribute('data-revealed', 'true');
  });

  test('keyboard arrow parity: ArrowLeft=Good, ArrowDown=Again, ArrowUp=Easy, ArrowRight=Undo', async ({
    page,
  }) => {
    await page.goto('/?device=gestures3');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    const initialNew = Number(await page.getByTestId('count-new').textContent());
    const firstWord = await page.getByTestId('front-field-word').textContent();

    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew - 1));
    await expect(page.getByTestId('front-field-word')).not.toHaveText(firstWord ?? '');

    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew));
    await expect(page.getByTestId('front-field-word')).toHaveText(firstWord ?? '');

    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew - 1));

    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew));
    await expect(page.getByTestId('front-field-word')).toHaveText(firstWord ?? '');

    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('count-new')).toHaveText(String(initialNew - 1));
  });

  test('touch devices show a one-time dismissible swipe tutorial hint that stays dismissed', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto('/?device=gesturesguide');
    await expect(page.getByTestId('study-card')).toBeVisible();

    const guide = page.getByTestId('swipe-guide');
    await expect(guide).toBeVisible();
    await expect(guide).toContainText('← Good');
    await expect(guide).toContainText('↓ Again');
    await expect(guide).toContainText('↑ Easy');
    await expect(guide).toContainText('→ Back');

    await page.getByTestId('swipe-guide-dismiss').click();
    await expect(guide).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible();
    await expect(page.getByTestId('swipe-guide')).toHaveCount(0);
    await context.close();
  });

  test("the swipe hint shows the user's swipe actions and leaves out Nothing", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 320, height: 568 },
      isMobile: true,
      hasTouch: true,
    });
    await keepSettingsOpen(context);
    const page = await context.newPage();
    await page.goto('/?device=gesturesguide2');
    await expect(page.getByTestId('swipe-guide')).toBeVisible();

    await page.getByRole('button', { name: 'Settings' }).first().click();
    await setSwipeAction(page, 'left', 'easy');
    await setSwipeAction(page, 'down', 'none');
    await setSwipeAction(page, 'right', 'again');
    const overflow = await page.evaluate(
      () => (document.scrollingElement ?? document.documentElement).scrollWidth - innerWidth,
    );
    expect(overflow, 'Settings must not scroll sideways on a small phone').toBeLessThanOrEqual(1);
    // Exact: the Settings "Study" section header is a button too, and starts with the same word.
    await page.getByRole('button', { name: 'Study', exact: true }).first().click();

    const guide = page.getByTestId('swipe-guide');
    await expect(guide).toBeVisible();
    await expect(guide).toContainText('← Easy');
    await expect(guide).toContainText('↑ Easy');
    await expect(guide).toContainText('→ Again');
    await expect(guide).not.toContainText('↓');
    await expect(guide).not.toContainText('Good');
    await expect(guide).not.toContainText('Back');
    await context.close();
  });
});
