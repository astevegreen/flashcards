import { expect, test } from '@playwright/test';
import { deckRow, openLibrary, startInLibrary } from './helpers/library.ts';

const DECK = 'My typed words';

test.describe('Add card', () => {
  test('adds cards from a deck row and from Words, lists them, and studies them', async ({
    page,
  }) => {
    await startInLibrary(page, 'addcard');
    await page.getByPlaceholder('Deck name (e.g., TOPIK II Verbs)').fill(DECK);
    await page.getByRole('button', { name: 'Create Deck' }).click();
    await expect(page.getByText(`Created deck "${DECK}".`)).toBeVisible();

    // From the deck row: the note editor, opened empty, titled Add Card, with no Archive.
    const row = deckRow(page, DECK);
    await row.getByRole('button', { name: 'Add card', exact: true }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.getByRole('heading', { name: 'Add Card' })).toBeVisible();
    await expect(dialog.getByTestId('archive-note-btn')).toHaveCount(0);
    const word = dialog.getByTestId('field-input-word');
    await expect(word).toHaveValue('');

    // A note with every front field empty is refused.
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog.getByTestId('add-note-error')).toHaveText('Fill in at least one of: Word.');

    // Save and add another keeps the editor open, cleared, at the first field.
    await word.fill('나무');
    await dialog.getByTestId('field-input-meaning').fill('tree');
    await dialog.getByTestId('add-note-save-another').click();
    await expect(dialog.getByTestId('add-note-status')).toContainText(`Card added to ${DECK}`);
    await expect(word).toHaveValue('');
    await expect(word).toBeFocused();

    // The same word again is only warned about.
    await word.fill('나무');
    await expect(dialog.getByTestId('add-note-duplicate-warning')).toContainText(
      'already has a card with this word',
    );
    await word.fill('');
    await expect(dialog.getByTestId('add-note-duplicate-warning')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(row).toContainText('1 notes');
    await expect(row).toContainText('1 new');

    // From Words on All Decks: the deck picker starts on the deck last added to.
    await page.getByRole('button', { name: 'Words' }).first().click();
    await expect(page.getByTestId('browse-list')).toBeVisible();
    await page.getByTestId('browse-add-card').click();
    await expect(dialog.getByTestId('add-note-deck-select').locator('option:checked')).toHaveText(
      `${DECK} (ko)`,
    );
    await word.fill('꽃');
    await dialog.getByTestId('field-input-meaning').fill('flower');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    await page.getByLabel('Filter by deck').selectOption({ label: DECK });
    await expect(page.locator('h1', { hasText: 'Words' })).toContainText('(2)');
    const list = page.getByTestId('browse-list');
    await expect(list).toContainText('나무');
    await expect(list).toContainText('꽃');

    // Both are new cards in the deck's Study queue, in the order they were added.
    await openLibrary(page);
    await expect(row).toContainText('2 new');
    await row.getByRole('button', { name: 'Study', exact: true }).click();
    const card = page.getByTestId('study-card');
    await expect(card).toContainText('나무');
    await page.keyboard.press('Space');
    await expect(card).toContainText('tree');
    await page.getByTestId('rate-good').click();
    await expect(card).toContainText('꽃');
  });

  test.describe('on a 320 px phone', () => {
    test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });

    test('the Words button and the editor fit without sideways scrolling', async ({ page }) => {
      await page.goto('/?device=addcardphone');
      await expect(page.getByTestId('study-card')).toBeVisible();
      await page.getByRole('button', { name: 'Words' }).first().click();
      await expect(page.getByTestId('browse-list')).toBeVisible();
      await page.getByTestId('browse-add-card').tap();
      const dialog = page.locator('dialog[open]');
      await expect(dialog.getByRole('heading', { name: 'Add Card' })).toBeVisible();
      for (const button of [
        dialog.getByRole('button', { name: 'Cancel' }),
        dialog.getByTestId('add-note-save-another'),
        dialog.getByRole('button', { name: 'Save', exact: true }),
      ]) {
        await expect(button).toBeInViewport();
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
});
