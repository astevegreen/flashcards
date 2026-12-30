import { expect, test, type Page } from '@playwright/test';

/** Settings' collapsible sections: closed, with their values, and what the device remembers. */

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByTestId('settings-toggle-study')).toBeVisible();
}

test.describe('Settings sections', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('every section starts closed and shows its value; the choice survives a reload', async ({
    page,
  }) => {
    await page.goto('/?device=a');
    await openSettings(page);
    await expect(page.getByTestId('settings-value-study')).toHaveText(
      '3 rating buttons · Deck order · Reminder off',
    );
    await expect(page.getByTestId('settings-value-data')).toHaveText('No backup file saved yet');
    await expect(page.getByTestId('toggle-deck-organization-btn')).toBeHidden();
    await expect(page.getByTestId('cloud-sync-card')).toBeHidden();
    await expect(page.getByTestId('backups-card')).toBeHidden();
    // The licence card and device actions are nested under the collapsed "About & legal" section.
    await expect(page.getByTestId('unlock-sunset-card')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reset Local Device Data' })).toHaveCount(0);

    await page.getByTestId('settings-toggle-data').click();
    await expect(page.getByTestId('backups-card')).toBeVisible();

    await page.reload();
    await openSettings(page);
    await expect(page.getByTestId('backups-card')).toBeVisible();
    await expect(page.getByTestId('toggle-deck-organization-btn')).toBeHidden();

    // Nothing scrolls sideways with every section open.
    for (const id of ['study', 'appearance', 'sync', 'languages', 'advanced']) {
      await page.getByTestId(`settings-toggle-${id}`).click();
    }
    await page.getByTestId('about-legal-toggle').click();
    await expect(page.getByTestId('unlock-sunset-card')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reset Local Device Data' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('a language with decks stays ticked, looks enabled and says why', async ({ page }) => {
    await page.goto('/?device=a');
    await openSettings(page);
    await page.getByTestId('settings-toggle-languages').click();
    const korean = page.getByTestId('language-toggle-ko');
    await expect(korean).toBeChecked();
    await expect(korean).toHaveAccessibleDescription(/^has \d+ decks?$/);
    await korean.focus();
    await page.keyboard.press('Space');
    await expect(korean).toBeChecked();
    expect(await korean.evaluate((el: HTMLInputElement) => el.disabled)).toBe(false);
  });
});
