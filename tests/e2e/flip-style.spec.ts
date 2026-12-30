import { expect, test } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';

test.beforeEach(({ context }) => keepSettingsOpen(context));

/**
 * Settings › "When you flip a card" › Turn the card: each tap replaces the face. The Korean
 * sample layout shows `word`, then `hanja` + `meaning` alone (side 2), then everything together.
 */
test.describe('Flip style', () => {
  test('Turn the card: side 2 replaces side 1, the last flip shows everything', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?device=flipstyle');
    await expect(page.getByTestId('study-card')).toBeVisible();

    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.getByTestId('flip-style-below')).toBeChecked();
    await page.getByLabel('Turn the card').check();
    await expect(page.getByTestId('flip-style-turn')).toBeChecked();

    await page.getByRole('button', { name: 'Study' }).first().click();
    const card = page.getByTestId('study-card');
    await expect(card).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    const word = page.getByTestId('front-field-word');
    await expect(word).toBeVisible();

    // Side 2: the first reveal step alone; the rating buttons are already there.
    await card.click();
    await expect(page.getByTestId('back-field-meaning')).toBeVisible();
    await expect(word).toBeHidden();
    await expect(page.getByTestId('back-field-example')).toHaveCount(0);
    await expect(page.getByTestId('rating-bar')).toBeVisible();
    await expect(page.getByTestId('reveal-more-button')).toHaveText('Next side (2/3) · Space');
    // Reduced motion: no turn animation plays.
    const animations = await page
      .locator('.card-scroll-inner')
      .evaluate((el) => el.getAnimations().length);
    expect(animations).toBe(0);

    // The last flip: front and every step on one face.
    await page.keyboard.press('Space');
    await expect(word).toBeVisible();
    await expect(page.getByTestId('back-field-meaning')).toBeVisible();
    await expect(page.getByTestId('card-extras-panel')).toBeVisible();
    await expect(page.getByTestId('back-field-example')).toBeVisible();

    // And round again: the front, then side 2.
    await card.click();
    await expect(word).toBeVisible();
    await expect(page.getByTestId('card-back')).toHaveCount(0);
    await expect(page.getByTestId('rating-bar')).toBeVisible();
    await card.click();
    await expect(word).toBeHidden();
    await expect(page.getByTestId('back-field-meaning')).toBeVisible();

    // Back to Add below: the front stays under the first step.
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await page.getByLabel('Add below').check();
    await page.getByRole('button', { name: 'Study' }).first().click();
    await expect(card).toBeVisible();
    await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
    await card.click();
    await expect(page.getByTestId('back-field-meaning')).toBeVisible();
    await expect(word).toBeVisible();
    await expect(page.getByTestId('reveal-more-button')).toHaveText('Reveal more (1/2) · Space');
  });
});
