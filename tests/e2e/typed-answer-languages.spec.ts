import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';
import { chooseDirection, openDeckOptions } from './helpers/library.ts';

/**
 * Typed answers beyond Japanese (phase4.spec.ts covers Japanese): Mandarin pinyin with tone
 * numbers, tone marks and "Ignore tones", and Korean Hangul with the leniency the matcher allows
 * (`packages/core/src/study/answer-match.ts`). Every case grades through the real study screen.
 */

async function openTypedLayout(
  page: Page,
  deckName: string,
  promptField: string,
  answerField: string,
): Promise<void> {
  await page.getByRole('button', { name: 'Decks' }).first().click();
  const deckRow = page.locator('[data-testid^="deck-row-"]', { hasText: deckName });
  await expect(deckRow).toBeVisible();
  await openDeckOptions(deckRow);

  const addForm = deckRow.locator('[data-testid^="add-layout-form-"]');
  await addForm.getByLabel('Answer mode').selectOption('typed');
  await addForm.getByLabel('Layout label').fill('Typed');
  await addForm.getByLabel('Prompt field').selectOption(promptField);
  await addForm.getByLabel('Answer field').selectOption(answerField);
  await addForm.locator('[data-testid^="add-layout-submit-"]').click();

  // Turn the default Flip layout off so the typed layout is the one studied.
  await chooseDirection(deckRow, 'other');
  await deckRow.getByRole('button', { name: 'Study' }).click();
  await expect(page.getByTestId('study-card')).toHaveAttribute('data-answer-mode', 'typed');
}

interface TypedCase {
  /** What to type. */
  input: string;
  correct: boolean;
  /** A correct answer the matcher accepted with a spacing note. */
  spacingNote?: boolean;
}

/**
 * Studies each card of the deck once. `cases` maps a text shown on the card front to what to type
 * there; the deck's card order is not part of the contract, so the front picks the case.
 * Every card is rated Good (an override when the matcher suggested Again), so none comes back.
 */
async function studyEachCard(
  page: Page,
  cases: Readonly<Record<string, TypedCase>>,
): Promise<void> {
  const seen = new Set<string>();
  for (let n = 0; n < Object.keys(cases).length; n++) {
    const input = page.getByTestId('typed-answer-input');
    await expect(input).toBeVisible();
    const front = await page.getByTestId('study-card').innerText();
    const key = Object.keys(cases).find((k) => front.includes(k) && !seen.has(k));
    if (key === undefined) throw new Error(`No case for the card front: ${front}`);
    seen.add(key);
    const testCase = cases[key];
    if (testCase === undefined) throw new Error(`No case for ${key}`);

    await input.fill(testCase.input);
    await input.press('Enter');

    const feedback = page.getByTestId('typed-answer-feedback');
    await expect(feedback, `answer "${testCase.input}" for ${key}`).toContainText(
      testCase.correct ? 'Correct' : 'Check differences',
    );
    await expect(page.getByTestId(testCase.correct ? 'rate-good' : 'rate-again')).toHaveAttribute(
      'data-suggested',
      'true',
    );
    await expect(page.getByTestId('typed-answer-note')).toHaveCount(testCase.spacingNote ? 1 : 0);
    if (!testCase.correct) await expect(page.getByTestId('typed-answer-diff')).toBeVisible();
    await page.getByTestId('rate-good').click();
  }
  expect(seen.size).toBe(Object.keys(cases).length);
}

test.describe('Typed answers: Mandarin and Korean', () => {
  test.beforeEach(async ({ page }) => {
    await keepSettingsOpen(page);
  });

  test('Mandarin: numbered and marked pinyin match; tones count unless ignored', async ({
    page,
  }) => {
    await page.goto('/?device=typedzh');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openTypedLayout(page, 'Mandarin Basics (ZH)', 'word', 'reading');

    // The "Ignore tones" switch is offered for Mandarin only, and starts off.
    await expect(page.getByLabel('Ignore tones')).not.toBeChecked();

    await studyEachCard(page, {
      // Tone numbers, as the card stores them.
      学习: { input: 'xue2 xi2', correct: true },
      // Tone marks, with the space left out (pinyin spacing is silent): 旅行 is stored as lv3 xing2.
      旅行: { input: 'lǚxíng', correct: true },
      // Right letters, tones missing: wrong while tones count (朋友 is stored as peng2 you5).
      朋友: { input: 'peng you', correct: false },
    });
  });

  test('Mandarin: Ignore tones accepts any tones on the right syllables, not other letters', async ({
    page,
  }) => {
    await page.goto('/?device=typedzh2');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openTypedLayout(page, 'Mandarin Basics (ZH)', 'word', 'reading');

    await page.getByLabel('Ignore tones').check();
    await expect(page.getByLabel('Ignore tones')).toBeChecked();

    await studyEachCard(page, {
      // No tones at all.
      学习: { input: 'xue xi', correct: true },
      // Wrong tones on the right syllables (stored lv3 xing2).
      旅行: { input: 'lv1 xing4', correct: true },
      // Other letters stay wrong.
      朋友: { input: 'pang you', correct: false },
    });
  });

  test('Korean: Hangul matches with the Hanja optional, decomposed jamo and loose spacing', async ({
    page,
  }) => {
    await page.goto('/?device=typedko');
    await expect(page.getByTestId('study-card')).toBeVisible();
    // Prompt: the meaning; answer: the word, stored like 학교 (學校).
    await openTypedLayout(page, 'Korean Core + Hanja', 'meaning', 'word');

    // Neither Japanese nor Mandarin switches are offered for Korean.
    await expect(page.getByLabel('Ignore tones')).toHaveCount(0);
    await expect(page.getByLabel('Hiragana = Katakana')).toHaveCount(0);

    await studyEachCard(page, {
      // The bare Hangul; typed as decomposed jamo (NFC folds it back).
      school: { input: '학교'.normalize('NFD'), correct: true },
      // A space inside the word: accepted, and the spacing note shows.
      library: { input: '도서 관', correct: true, spacingNote: true },
      // The whole stored answer, Hanja in brackets and all.
      'promise; appointment': { input: '약속 (約束)', correct: true },
      // One wrong syllable.
      experience: { input: '경혐', correct: false },
    });
  });
});
