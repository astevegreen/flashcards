import { expect, test, type Page } from '@playwright/test';
import { createDeck } from './helpers/library.ts';

const browseHeading = (page: Page) => page.locator('h1', { hasText: 'Library' });

test.describe('Duplicate finder', () => {
  test('finds a note repeated in another deck; tag and archive act on it', async ({ page }) => {
    await page.goto('/?device=dupes');
    await expect(page.getByTestId('study-card')).toBeVisible();

    // An "imported list" that repeats 학교 from the sample deck (extra spaces, decomposed Hangul).
    await createDeck(page, 'TOPIK list');
    await expect(page.getByText('Created deck "TOPIK list".')).toBeVisible();
    await page.getByTestId('import-export-tab-import').click();
    const word = '학교 (學校)'.normalize('NFD');
    await page
      .getByTestId('bring-link-input')
      .fill(`Word,Meaning\n"  ${word} ",school\n바다,ocean`);
    await page.getByTestId('bring-link-submit').click();
    await page.getByTestId('bring-csv-target').selectOption({ label: 'TOPIK list' });
    await page.getByTestId('bring-csv-import-btn').click();
    await expect(page.getByTestId('bring-csv-status')).toContainText('Imported 2 note(s)');

    await page.getByRole('button', { name: 'Library', exact: true }).first().click();
    await expect(page.getByTestId('browse-list')).toBeVisible();
    await page.getByTestId('open-duplicate-finder').click();
    const finder = page.getByTestId('duplicate-finder');
    await expect(finder).toBeVisible();
    await expect(finder.getByTestId('duplicate-group-count')).toHaveText('(1)');
    const group = finder.getByTestId('duplicate-group');
    await expect(group).toContainText('학교 (學校)');
    await expect(group).toContainText('Korean Core + Hanja');
    await expect(group).toContainText('TOPIK list');

    // Open shows the note in the editor.
    await group.getByTestId('duplicate-open').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Tag the group, then find it with #duplicate.
    await group.getByTestId('duplicate-tag-group').click();
    await expect(finder.getByTestId('duplicate-message')).toHaveText(
      'Tagged "duplicate" on 2 notes.',
    );
    await page
      .getByPlaceholder(/search/i)
      .first()
      .fill('#duplicate');
    await expect(browseHeading(page)).toContainText('(2)');

    // Archive the imported copy: the group goes away.
    const imported = group.locator('[data-testid^="duplicate-note-"]', { hasText: 'TOPIK list' });
    await imported.getByTestId('duplicate-archive').click();
    await expect(finder.getByTestId('duplicate-group-count')).toHaveText('(0)');
    await expect(browseHeading(page)).toContainText('(1)');
  });

  test('selects the extra copies, tags them, and archives them after a confirm', async ({
    page,
  }) => {
    await page.goto('/?device=dupesbulk');
    await expect(page.getByTestId('study-card')).toBeVisible();

    // A newer deck repeating two words of the sample Korean deck.
    await page.getByRole('button', { name: 'Decks' }).first().click();
    await page.getByPlaceholder('Deck name (e.g., TOPIK II Verbs)').fill('TOPIK list');
    await page.getByRole('button', { name: 'Create Deck' }).click();
    await expect(page.getByText('Created deck "TOPIK list".')).toBeVisible();
    await page.getByTestId('import-export-btn').click();
    await page
      .getByTestId('bring-link-input')
      .fill('Word,Meaning\n학교 (學校),school\n도서관 (圖書館),library\n바다,ocean');
    await page.getByTestId('bring-link-submit').click();
    await page.getByTestId('bring-csv-target').selectOption({ label: 'TOPIK list' });
    await page.getByTestId('bring-csv-import-btn').click();
    await expect(page.getByTestId('bring-csv-status')).toContainText('Imported 3 note(s)');

    await page.getByRole('button', { name: 'Library', exact: true }).first().click();
    await expect(page.getByTestId('browse-list')).toBeVisible();
    await page.getByTestId('open-duplicate-finder').click();
    const finder = page.getByTestId('duplicate-finder');
    await expect(finder.getByTestId('duplicate-group-count')).toHaveText('(2)');
    const archiveSelected = finder.getByTestId('duplicate-archive-selected');
    await expect(archiveSelected).toHaveText('Archive selected (0)');
    await expect(archiveSelected).toBeDisabled();

    // The sample deck is older, so its notes stay unselected and the imported copies are picked.
    await finder.getByTestId('duplicate-select-extras').click();
    await expect(archiveSelected).toHaveText('Archive selected (2)');
    const rows = finder.locator('[data-testid^="duplicate-note-"]');
    const imported = rows.filter({ hasText: 'TOPIK list' });
    const sample = rows.filter({ hasText: 'Korean Core + Hanja' });
    await expect(imported.getByTestId('duplicate-select')).toHaveCount(2);
    for (const box of await imported.getByTestId('duplicate-select').all()) {
      await expect(box).toBeChecked();
    }
    for (const box of await sample.getByTestId('duplicate-select').all()) {
      await expect(box).not.toBeChecked();
    }

    // Select none clears; one checkbox picks a single note.
    await finder.getByTestId('duplicate-select-none').click();
    await expect(archiveSelected).toHaveText('Archive selected (0)');
    await finder.getByTestId('duplicate-select-extras').click();

    // Tag the selection with a custom tag, then find it by that tag.
    await finder.getByTestId('duplicate-tag-input').fill('topik-copy');
    await finder.getByTestId('duplicate-tag-selected').click();
    await expect(finder.getByTestId('duplicate-message')).toHaveText(
      'Added "topik-copy" to 2 notes.',
    );
    await page
      .getByPlaceholder(/search/i)
      .first()
      .fill('#topik-copy');
    await expect(browseHeading(page)).toContainText('(2)');

    // Cancelling the confirm archives nothing.
    page.once('dialog', (dialog) => {
      expect(dialog.message()).toContain('Archive 2 notes?');
      expect(dialog.message()).toContain('restore them');
      void dialog.dismiss();
    });
    await archiveSelected.click();
    await expect(finder.getByTestId('duplicate-group-count')).toHaveText('(2)');

    page.once('dialog', (dialog) => void dialog.accept());
    await archiveSelected.click();
    await expect(finder.getByTestId('duplicate-group-count')).toHaveText('(0)');
    await expect(finder.getByTestId('duplicate-message')).toContainText('Archived 2 notes.');
    await expect(browseHeading(page)).toContainText('(0)');

    // Archived, not deleted: both notes wait under Archived, restorable.
    await page.getByTestId('archived-notes-filter').click();
    await expect(browseHeading(page)).toContainText('(2)');
  });
});
