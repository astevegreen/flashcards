import { expect, test, type Page } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';
import { openDeckOptions } from './helpers/library.ts';

/**
 * Settings > Advanced features: a new collection hides courses, lesson pages, linked sources (in
 * Settings), the FSRS optimizer and the layout builders until the switch is on; a collection that
 * already uses
 * them (the sample decks hold courses and pages) starts with it on; a choice made on the switch
 * beats that detection and survives a reload.
 */

const SWITCH = 'advanced-features-switch';

async function onboardKorean(page: Page): Promise<void> {
  await page.goto('/');
  const onboarding = page.getByTestId('onboarding');
  // Korean has exactly one starter deck, so the first tap adds it and lands on Study.
  await onboarding.getByTestId('onboarding-language-ko').click();
  await expect(page.getByTestId('study-card')).toBeVisible();
}

async function openLibrary(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Decks' }).first().click();
  await expect(page.locator('h1', { hasText: 'Decks' })).toBeVisible();
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByTestId(SWITCH)).toBeVisible();
}

async function expectAdvancedSections(page: Page, shown: boolean): Promise<void> {
  const count = shown ? 1 : 0;
  await expect(page.getByTestId('courses-panel')).toHaveCount(count);
  await expect(page.getByTestId('pages-panel')).toHaveCount(count);
  // Linked sources live in Settings now, never on Decks.
  await expect(page.getByTestId('sources-panel')).toHaveCount(0);
  const row = page.locator('[data-testid^="deck-row-"]').first();
  await openDeckOptions(row);
  await expect(row.locator('[data-testid^="add-layout-form-"]')).toHaveCount(count);
  // The optimizer panel shows its eligible-review count.
  await expect(row.locator('[data-testid="fsrs-optimizer-count"]')).toHaveCount(count);
}

test.beforeEach(({ context }) => keepSettingsOpen(context));

test.describe('Advanced features switch', () => {
  test('a new collection hides the expert sections; the switch shows them and is remembered', async ({
    page,
  }) => {
    await onboardKorean(page);
    await openSettings(page);
    await expect(page.getByTestId(SWITCH)).not.toBeChecked();
    await expect(page.getByTestId('sources-panel')).toHaveCount(0);

    await openLibrary(page);
    await expectAdvancedSections(page, false);
    // Plain Import stays.
    await expect(page.getByTestId('import-export-btn')).toBeVisible();

    await openSettings(page);
    await page.getByTestId(SWITCH).check();
    await expect(page.getByTestId('sources-panel')).toBeVisible();
    await openLibrary(page);
    await expectAdvancedSections(page, true);

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId(SWITCH)).toBeChecked();
  });

  test('a collection that already uses them starts on, and turning it off sticks', async ({
    page,
  }) => {
    await page.goto('/?device=advanced1');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openSettings(page);
    await expect(page.getByTestId(SWITCH)).toBeChecked();

    await page.getByTestId(SWITCH).uncheck();
    await openLibrary(page);
    await expectAdvancedSections(page, false);

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId(SWITCH)).not.toBeChecked();
  });

  test('Reset Local Device Data forgets the choice', async ({ page }) => {
    await onboardKorean(page);
    await openSettings(page);
    await page.getByTestId(SWITCH).check();
    await page.getByTestId('about-legal-toggle').click();

    page.on('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Reset Local Device Data' }).click();
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('flash.advancedFeatures')))
      .toBeNull();
  });
});
