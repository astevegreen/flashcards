import { expect, test, type Page } from '@playwright/test';
import { chooseDirection } from './helpers/library.ts';

async function setKoreanDirection(page: Page, label: string, value: string): Promise<void> {
  await page.getByRole('button', { name: 'Decks' }).first().click();
  await expect(page.getByRole('heading', { name: 'Decks' })).toBeVisible();
  const koRow = page.locator('[data-testid^="deck-row-"]', { hasText: 'Korean Core + Hanja' });
  await chooseDirection(koRow, { label });
  await expect(koRow.getByLabel('Study direction')).toHaveValue(value);
}

async function studyKorean(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Study' }).first().click();
  await page.getByLabel('Select deck to study').selectOption({ label: 'Korean Core + Hanja' });
}

test.describe('Study direction', () => {
  test('English → Korean shows the meaning first; Korean → English the word', async ({ page }) => {
    await page.goto('/?device=direction');
    await expect(page.getByTestId('study-card')).toBeVisible();

    await setKoreanDirection(page, 'English → Korean', 'production');
    await studyKorean(page);
    await expect(page.getByTestId('front-field-meaning')).toBeVisible();
    await expect(page.getByTestId('front-field-word')).toHaveCount(0);

    await setKoreanDirection(page, 'Korean → English', 'recognition');
    await studyKorean(page);
    await expect(page.getByTestId('front-field-word')).toBeVisible();
    await expect(page.getByTestId('front-field-meaning')).toHaveCount(0);
  });
});
