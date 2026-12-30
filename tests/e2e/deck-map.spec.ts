import { expect, test, type Page } from '@playwright/test';
import {
  createHanjaDeck,
  createMixedTagDeck,
  createTopicDeck,
  createUntaggedDeck,
  mapLabelProblems,
  openDeckMap,
} from './helpers/deck-map.ts';
import { sidewaysOverflow } from './helpers/layout.ts';
import { KO_DECK, deckRow, startInLibrary } from './helpers/library.ts';
import { keepSettingsOpen } from './helpers/settings.ts';

const PRESETS = [
  'celadon',
  'sakura',
  'persimmon',
  'wisteria',
  'indigo',
  'dancheong',
  'plum',
  'ember',
] as const;

/** Reveals and answers Easy until Study has no card left. */
async function answerAll(page: Page): Promise<void> {
  const card = page.getByTestId('study-card');
  const done = page.getByTestId('study-filter-clear-empty');
  for (let i = 0; i < 12; i += 1) {
    await expect(card.or(done).first()).toBeVisible();
    if (await done.isVisible()) return;
    await page.keyboard.press('Space');
    await page.getByTestId('rate-easy').click();
  }
  throw new Error('Study still has cards');
}

test.describe('Deck map', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('deck menu to a topic to Study, then practice once nothing is ready', async ({ page }) => {
    await startInLibrary(page, 'deckmap');
    await openDeckMap(page);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(KO_DECK);
    await expect(page.getByTestId('map-suggested')).toContainText('Suggested next');

    await page.getByTestId('map-topic-topic:daily').click();
    const sheet = page.getByRole('dialog', { name: 'daily' });
    await expect(sheet).toContainText('2 cards ready now.');
    await expect(sheet.getByTestId('topic-study')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId('map-topic-topic:daily')).toBeFocused();

    await page.getByTestId('map-topic-topic:daily').click();
    await sheet.getByRole('button', { name: 'Study this topic' }).click();
    await expect(page.getByTestId('study-filter-chip')).toContainText('daily');
    await answerAll(page);

    await openDeckMap(page);
    await page.getByTestId('map-topic-topic:daily').click();
    await expect(sheet).toContainText('Nothing is ready right now.');
    await expect(sheet.getByTestId('topic-study')).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Practise these anyway' }).click();
    await expect(page.getByTestId('study-filter-chip')).toContainText('daily · Practice');
    await expect(page.getByTestId('study-card')).toBeVisible();
  });

  test('opens from Statistics; Back returns to the control that opened it', async ({ page }) => {
    await startInLibrary(page, 'deckmapback');
    await openDeckMap(page);
    await page.getByTestId('map-back').click();
    await expect(deckRow(page).locator('[data-testid^="deck-menu-btn-"]')).toBeFocused();

    await page.getByRole('button', { name: 'Stats' }).first().click();
    await expect(page.getByTestId('stats-deck-map')).toHaveCount(0);
    await page.getByLabel('Filter stats by deck').selectOption({ label: KO_DECK });
    await page.getByTestId('stats-deck-map').click();
    await expect(page.getByTestId('topic-map')).toBeVisible();
    await page.getByTestId('map-back').click();
    await expect(page.getByTestId('stats-deck-map')).toBeFocused();
  });

  test('groups a deck of mixed tags by topic, and remembers another choice', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await startInLibrary(page, 'deckmapgroup');
    await createMixedTagDeck(page, 'Shared words');
    await openDeckMap(page, 'Shared words');
    const groupBy = page.getByLabel('Group by');
    await expect(groupBy).toHaveValue('topic');
    await expect(page.getByTestId('map-topic-topic:topic::travel')).toBeVisible();
    expect(await mapLabelProblems(page)).toEqual([]);
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);

    await groupBy.selectOption({ label: 'Level' });
    await expect(page.locator('[data-testid^="map-topic-topic:"]')).toHaveCount(4);
    await page.getByTestId('map-back').click();
    await openDeckMap(page, 'Shared words');
    await expect(groupBy).toHaveValue('level');

    await page.getByTestId('map-topic-topic:level::2').click();
    await page.getByRole('button', { name: 'Study this topic' }).click();
    await expect(page.getByTestId('study-filter-chip')).toContainText('level 2');
    await expect(page.getByTestId('study-card')).toBeVisible();
  });

  test('the Korean starter deck opens on its topics', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('onboarding-language-ko').click();
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openDeckMap(page, 'Korean Starter');
    await expect(page.getByTestId('map-topic-topic:topic::food & drink')).toContainText(
      'Food & drink',
    );
    expect(await mapLabelProblems(page)).toEqual([]);
  });

  test('maps a deck without tags by its own order, and studies one section', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await startInLibrary(page, 'deckmaporder');
    await createUntaggedDeck(page, 'Plain words', 290);
    await openDeckMap(page, 'Plain words');
    await expect(page.locator('[data-testid^="map-topic-topic:"]')).toHaveCount(12);
    expect(await mapLabelProblems(page)).toEqual([]);
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: /^Words 276–290\./ }).click();
    await page.getByRole('button', { name: 'Study this section' }).click();
    await expect(page.getByTestId('study-filter-chip')).toContainText('Words 276–290');
    await expect(page.getByTestId('study-card')).toContainText(
      /단어(27[6-9]|28\d|290)|word (27[6-9]|28\d|290)/,
    );
  });

  test('groups Korean words by the Hanja they share, and studies one', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await startInLibrary(page, 'deckmaphanja');
    await createHanjaDeck(page, 'Hanja words');
    await openDeckMap(page, 'Hanja words');
    await page.getByTestId('map-group-by').selectOption({ label: 'Shared Hanja' });
    await expect(page.getByTestId('map-topic-topic: hanja::學')).toContainText('學 학');
    expect(await mapLabelProblems(page)).toEqual([]);

    await page.getByTestId('map-topic-topic: hanja::學').click();
    const sheet = page.getByRole('dialog', { name: '學 학' });
    await expect(sheet.getByTestId('topic-words').getByRole('listitem')).toHaveCount(8);
    await expect(sheet.getByTestId('topic-study')).toBeInViewport();
    await sheet.getByRole('button', { name: 'Study these words' }).click();
    await expect(page.getByTestId('study-filter-chip')).toContainText('學 학');
  });

  test('30 topics fit a 320 px phone in every preset theme, and open their subtopics', async ({
    page,
  }) => {
    await keepSettingsOpen(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await startInLibrary(page, 'deckmap30');
    await createTopicDeck(page, 'Everyday words');
    await openDeckMap(page, 'Everyday words');
    await expect(page.getByRole('heading', { name: 'More topics' })).toBeVisible();

    // One answer makes the other 29 topics overlooked, so the map has to draw all 30.
    await page.getByTestId('map-topic-topic:food & drink').click();
    await page.getByTestId('topic-study').click();
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.keyboard.press('Space');
    await page.getByTestId('rate-easy').click();
    for (const theme of PRESETS) {
      await page.getByRole('button', { name: 'Settings' }).first().click();
      await page.getByTestId(`theme-${theme}`).click();
      await openDeckMap(page, 'Everyday words');
      await expect(page.locator('[data-testid^="map-topic-topic:"]')).toHaveCount(30);
      expect(await mapLabelProblems(page), theme).toEqual([]);
      expect(await sidewaysOverflow(page), theme).toBeLessThanOrEqual(0);
    }

    await page.getByTestId('map-topic-topic:food & drink').click();
    await page.getByRole('button', { name: 'See 2 subtopics' }).click();
    await expect(page.getByTestId('map-topic-topic:food & drink::fruit')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await page.getByTestId('map-path-0').click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Everyday words');
  });
});
