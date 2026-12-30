import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';
import { openDeckOptions } from './helpers/library.ts';

/**
 * Removing a card and a deck. The app has no one-step delete for a card: "Archive Note" in the
 * note editor takes the note and its cards out of Browse and Study, and Restore brings them back
 * (that is the undo). A deck is archived first, then deleted for good from the archived list
 * after a confirmation; that one can't be undone.
 */

const KOREAN = 'Korean Core + Hanja';
const KOREAN_CARDS = 4;

async function openStudy(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Study' }).first().click();
  await expect(page.getByTestId('study-card')).toBeVisible();
}

async function newCount(page: Page): Promise<number> {
  await openStudy(page);
  return Number(await page.getByTestId('count-new').textContent());
}

async function openBrowse(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Library', exact: true }).first().click();
  await expect(page.getByTestId('browse-list')).toBeVisible();
}

const browseHeading = (page: Page) => page.locator('h1', { hasText: 'Library' });
const noteRow = (page: Page, text: string) =>
  page.locator('[data-testid^="browse-row-"]', { hasText: text });

async function showKoreanNotes(page: Page, count: number): Promise<void> {
  await page.getByLabel('Filter by deck').selectOption({ label: KOREAN });
  await expect(browseHeading(page)).toContainText(`(${count})`);
}

test.describe('Deleting a card and a deck', () => {
  test.beforeEach(async ({ page }) => {
    await keepSettingsOpen(page);
  });

  test('archiving a note removes its card from Browse and Study; Restore undoes it; it survives a reload', async ({
    page,
  }) => {
    await page.goto('/?device=delcard');
    await expect(page.getByTestId('study-card')).toBeVisible();
    const newBefore = Number(await page.getByTestId('count-new').textContent());

    await openBrowse(page);
    await showKoreanNotes(page, KOREAN_CARDS);
    await expect(noteRow(page, '학교')).toHaveCount(1);

    // Archive it from the note editor.
    await noteRow(page, '학교').getByRole('button').first().click();
    await page.getByTestId('archive-note-btn').click();
    await expect(page.getByTestId('archive-note-btn')).toHaveCount(0);

    await expect(noteRow(page, '학교')).toHaveCount(0);
    await expect(browseHeading(page)).toContainText(`(${KOREAN_CARDS - 1})`);
    await expect(
      page.getByTestId('browse-state-filter').locator('option[value="archived"]'),
    ).toContainText('Archived (1)');

    // Study no longer counts its card.
    expect(await newCount(page)).toBe(newBefore - 1);

    // A reload keeps it gone (the events are saved).
    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible();
    expect(Number(await page.getByTestId('count-new').textContent())).toBe(newBefore - 1);
    await openBrowse(page);
    await showKoreanNotes(page, KOREAN_CARDS - 1);
    await expect(noteRow(page, '학교')).toHaveCount(0);

    // The undo: Restore from the archived list.
    await page.getByTestId('browse-state-filter').selectOption('archived');
    await expect(noteRow(page, '학교')).toHaveCount(1);
    await noteRow(page, '학교').locator('[data-testid^="browse-restore-note-"]').click();
    await expect(noteRow(page, '학교')).toHaveCount(0);
    await page.getByTestId('browse-state-filter').selectOption('');
    await expect(browseHeading(page)).toContainText(`(${KOREAN_CARDS})`);
    await expect(noteRow(page, '학교')).toHaveCount(1);
    expect(await newCount(page)).toBe(newBefore);

    // And the restore survives a reload too.
    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible();
    expect(Number(await page.getByTestId('count-new').textContent())).toBe(newBefore);
  });

  test('a deck is archived, then deleted for good after a confirmation; Cancel keeps it; it stays gone after a reload', async ({
    page,
  }) => {
    await page.goto('/?device=deldeck');
    await expect(page.getByTestId('study-card')).toBeVisible();
    const newBefore = Number(await page.getByTestId('count-new').textContent());

    await page.getByRole('button', { name: 'Decks' }).first().click();
    const deckRows = page.locator('[data-testid^="deck-row-"]');
    const koreanRow = deckRows.filter({ hasText: KOREAN });
    const deckCount = 5;
    await expect(deckRows).toHaveCount(deckCount);
    await expect(koreanRow).toHaveCount(1);

    // Archive the deck: it leaves the list and Study, nothing is deleted.
    await openDeckOptions(koreanRow);
    await koreanRow.locator('[data-testid^="archive-deck-btn-"]').click();
    await expect(koreanRow).toHaveCount(0);
    await expect(deckRows).toHaveCount(deckCount - 1);
    await page.getByTestId('toggle-archived-decks-btn').click();
    const archivedRow = page.locator('[data-testid^="archived-deck-row-"]', { hasText: KOREAN });
    await expect(archivedRow).toHaveCount(1);

    // Cancel at the confirmation keeps the deck.
    await archivedRow.getByRole('button', { name: `Delete ${KOREAN}` }).click();
    const dialog = page.getByTestId('delete-deck-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(`${KOREAN_CARDS} cards`);
    await dialog.getByTestId('delete-deck-cancel').click();
    await expect(dialog).toHaveCount(0);
    await expect(archivedRow).toHaveCount(1);

    // Delete it for good.
    await archivedRow.getByRole('button', { name: `Delete ${KOREAN}` }).click();
    await page.getByTestId('delete-deck-confirm').click();
    await expect(archivedRow).toHaveCount(0);
    await expect(koreanRow).toHaveCount(0);

    // Study counts drop by the deck's cards, and Browse no longer has the deck or its notes.
    expect(await newCount(page)).toBe(newBefore - KOREAN_CARDS);
    await openBrowse(page);
    await expect(
      page.getByLabel('Filter by deck').locator('option', { hasText: KOREAN }),
    ).toHaveCount(0);
    await expect(noteRow(page, '학교')).toHaveCount(0);
    await expect(noteRow(page, '경험')).toHaveCount(0);

    // After a reload it is still gone: no deck row, no archived row, no notes.
    await page.reload();
    await expect(page.getByTestId('study-card')).toBeVisible();
    expect(Number(await page.getByTestId('count-new').textContent())).toBe(
      newBefore - KOREAN_CARDS,
    );
    await page.getByRole('button', { name: 'Decks' }).first().click();
    await expect(deckRows).toHaveCount(deckCount - 1);
    await expect(deckRows.filter({ hasText: KOREAN })).toHaveCount(0);
    await expect(page.getByTestId('toggle-archived-decks-btn')).toHaveCount(0);
    await openBrowse(page);
    await expect(noteRow(page, '학교')).toHaveCount(0);
  });
});
