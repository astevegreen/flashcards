import { expect, type Page } from '@playwright/test';
import { createDeck, deckRow, openLibrary, pressInDeckMenu } from './library.ts';

/** 30 topic names of everyday length, a few of them long. */
export const TOPIC_NAMES = [
  'Food & drink',
  'Travel',
  'Family',
  'Work',
  'School',
  'Weather',
  'Health & medicine',
  'Shopping',
  'Transportation',
  'Feelings',
  'Numbers',
  'Time',
  'Colours',
  'Animals',
  'House & home',
  'Clothes',
  'Hobbies',
  'Sports',
  'Music',
  'Body',
  'Nature',
  'City',
  'Technology & computers',
  'Politics',
  'Law',
  'Religion',
  'History',
  'Art',
  'Money',
  'Telecommunications',
] as const;

/**
 * Creates a deck with those 30 topics, from 2 words up to 10 each; "Food & drink" also has the
 * subtopics Fruit and Meat. Ends on the Decks screen.
 */
export async function createTopicDeck(page: Page, name: string): Promise<void> {
  const rows = TOPIC_NAMES.flatMap((topic, t) =>
    Array.from({ length: 2 + ((t * 5) % 9) }, (_, n) => `단어${t}-${n},word ${t}-${n},${topic}`),
  );
  const food = ['Fruit', 'Meat'].flatMap((sub) =>
    [1, 2, 3].map((n) => `${sub}${n},${sub} ${n},Food & drink::${sub}`),
  );
  await importNewDeck(page, name, [...rows, ...food]);
}

/**
 * Creates a deck whose words are tagged by topic, level and part of speech at once, as many shared
 * decks are. Every sixth word has no topic. Ends on the Decks screen.
 */
export async function createMixedTagDeck(page: Page, name: string): Promise<void> {
  const rows = Array.from({ length: 60 }, (_, n) => {
    const topic = n % 6 === 5 ? '' : `topic::${TOPIC_NAMES[n % 11]};`;
    const pos = ['noun', 'verb', 'adjective'][n % 3];
    return `단어${n},word ${n},${topic}level::${1 + (n % 4)};pos::${pos}`;
  });
  await importNewDeck(page, name, rows);
}

/** Creates a deck of `count` words without tags. Ends on the Decks screen. */
export async function createUntaggedDeck(page: Page, name: string, count: number): Promise<void> {
  await importNewDeck(
    page,
    name,
    Array.from({ length: count }, (_, n) => `단어${n + 1},word ${n + 1},`),
  );
}

/** Creates a deck and pastes `Word,Meaning,Tags` rows into it. */
async function importNewDeck(page: Page, name: string, rows: readonly string[]): Promise<void> {
  await createDeck(page, name);
  await expect(page.getByText(`Created deck "${name}".`)).toBeVisible();
  await page.getByTestId('import-export-tab-import').click();
  await page.getByTestId('bring-link-input').fill(['Word,Meaning,Tags', ...rows].join('\n'));
  await page.getByTestId('bring-link-submit').click();
  await page.getByTestId('bring-csv-target').selectOption({ label: name });
  await page.getByTestId('bring-csv-import-btn').click();
  await expect(page.getByTestId('bring-csv-status')).toContainText(
    `Imported ${rows.length} note(s)`,
  );
}

/** Opens a deck's map from its ⋯ menu. */
export async function openDeckMap(page: Page, deck?: string): Promise<void> {
  await openLibrary(page);
  await pressInDeckMenu(deckRow(page, deck), 'Map');
  await expect(page.getByTestId('deck-map')).toBeVisible();
}

interface LabelBox {
  text: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Each bubble's ring and lines of text, as drawn; and the bubbles whose text is cut off. */
function readMap(page: Page): Promise<{ boxes: LabelBox[]; cutOff: string[]; width: number }> {
  return page.getByTestId('topic-map').evaluate((map) => {
    const buttons = [...map.querySelectorAll('button')];
    const boxes = buttons.flatMap((button) =>
      [...button.children].map((part) => {
        const range = document.createRange();
        range.selectNodeContents(part);
        const { left, right, top, bottom } = (
          part.querySelector('svg') ?? range
        ).getBoundingClientRect();
        return { text: `${button.title} / ${part.textContent}`, left, right, top, bottom };
      }),
    );
    const cutOff = buttons
      .filter((button) => button.scrollHeight > button.clientHeight + 1)
      .map((button) => button.title);
    return { boxes, cutOff, width: window.innerWidth };
  });
}

function overlaps(a: LabelBox, b: LabelBox): boolean {
  const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return across > 1 && down > 1;
}

/**
 * What is wrong with the drawn map: texts that overlap, are cut off, or leave the screen. Empty
 * when it is fine.
 */
export async function mapLabelProblems(page: Page): Promise<string[]> {
  const { boxes, cutOff, width } = await readMap(page);
  // An empty map would pass every check below.
  expect(boxes.length).toBeGreaterThan(0);
  return [
    ...cutOff.map((title) => `cut off: ${title}`),
    ...boxes
      .filter((box) => box.left < -0.5 || box.right > width + 0.5)
      .map((box) => `off screen: ${box.text}`),
    ...boxes.flatMap((a, i) =>
      boxes
        .slice(i + 1)
        .filter((b) => overlaps(a, b))
        .map((b) => `overlap: ${a.text} with ${b.text}`),
    ),
  ];
}
