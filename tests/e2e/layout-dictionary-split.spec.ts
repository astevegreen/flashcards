import { expect, test, type Page } from '@playwright/test';
import { keepSettingsOpen } from './helpers/settings.ts';

/** Phase 13: dictionary list + detail split view on tablets, wider content on large monitors. */

test.use({
  viewport: { width: 820, height: 1180 },
  hasTouch: true,
  isMobile: true,
  // Fail a stuck click with the step that hung instead of the bare 30 s test timeout.
  actionTimeout: 10_000,
});

async function openKoreanDictionary(page: Page): Promise<void> {
  await page.goto('/?device=dictsplit');
  await expect(page.getByTestId('study-card')).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByTestId('pack-row-dict-krdict')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('pack-install-btn-dict-krdict').click();
  await expect(page.getByTestId('pack-installed-badge-dict-krdict')).toBeVisible({
    timeout: 10_000,
  });
  await page.getByRole('button', { name: 'Library', exact: true }).first().click();
  await page.getByTestId('browse-tab-dictionary').click();
  await expect(page.getByTestId('dictionary-panel')).toBeVisible();
}

test.beforeEach(({ context }) => keepSettingsOpen(context));

test.describe('Phase 13 dictionary split view', () => {
  test('tablet portrait shows the result list beside a detail pane', async ({ page }) => {
    await openKoreanDictionary(page);
    await page.getByTestId('dictionary-search-input').fill('ㅎㄱ');

    const results = page.getByTestId('dictionary-results');
    const detail = page.getByTestId('dictionary-detail');
    await expect(results.getByTestId('dict-entry-한국').first()).toBeVisible({ timeout: 5_000 });
    await expect(results.getByTestId('dict-entry-학교').first()).toBeVisible();

    // List + detail side by side; the first result is shown in detail.
    await expect(detail).toBeVisible();
    await expect(detail.getByTestId('dict-detail-headword')).toHaveText('한국');
    const listBox = await results.boundingBox();
    const detailBox = await detail.boundingBox();
    expect(listBox && detailBox).toBeTruthy();
    if (listBox && detailBox) {
      expect(detailBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width - 1);
      expect(Math.abs(detailBox.y - listBox.y)).toBeLessThanOrEqual(2);
    }
    // In split view the list rows are compact: full senses live in the detail pane.
    await expect(results.getByTestId('dict-senses-한국').first()).toBeHidden();
    await expect(detail).toContainText('Korea');

    // Tap a row's Details button to show it in detail.
    await results.getByTestId('dict-show-학교').first().click();
    await expect(detail.getByTestId('dict-detail-headword')).toHaveText('학교');
    await expect(results.getByTestId('dict-entry-학교').first()).toHaveAttribute(
      'data-selected',
      'true',
    );

    // Keyboard / D-pad: the Details button selects without a pointer.
    const showHanguk = results.getByTestId('dict-show-한국').first();
    await showHanguk.focus();
    await page.keyboard.press('Enter');
    await expect(detail.getByTestId('dict-detail-headword')).toHaveText('한국');
    await expect(showHanguk).toHaveAttribute('aria-pressed', 'true');

    // Add to Deck still works from the list row.
    await results.getByTestId('dict-add-btn-한국').first().click();
    await expect(results.getByTestId('dict-add-bar-한국')).toBeVisible();
  });

  test('Settings never scrolls sideways on a small phone', async ({ page }) => {
    // A select sized to its longest option used to push Settings wider than the viewport; with
    // Linux CI fonts that was 8 px at 390 px, enough to shift the Install button under the pointer.
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?device=dictsplit');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.getByTestId('pack-row-dict-krdict')).toBeVisible({ timeout: 10_000 });
    const overflow = await page.evaluate(() => {
      const root = document.scrollingElement ?? document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('phones keep the single-column list with inline senses', async ({ page }) => {
    // Installs the pack at phone size too: Settings no longer reflows when the first sync lands.
    await page.setViewportSize({ width: 390, height: 844 });
    await openKoreanDictionary(page);
    await page.getByTestId('dictionary-search-input').fill('먹었어요');
    const results = page.getByTestId('dictionary-results');
    await expect(results.getByTestId('dict-entry-먹다').first()).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('dictionary-detail')).toBeHidden();
    await expect(results.getByTestId('dict-senses-먹다').first()).toBeVisible();
  });

  for (const width of [320, 390, 1024]) {
    test(`a headword stays whole beside Details / Add at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openKoreanDictionary(page);
      await page.getByTestId('dictionary-search-input').fill('ㅎㄱ');
      const entry = page.getByTestId('dictionary-results').getByTestId('dict-entry-한국').first();
      await expect(entry).toBeVisible({ timeout: 5_000 });
      const headword = entry.locator('span', { hasText: /^한국$/ }).first();
      const box = await headword.boundingBox();
      // text-2xl / leading-none is one 24 px line; a mid-word break would be two.
      expect(box?.height ?? 99).toBeLessThan(36);
      // The buttons stay on screen and the page does not scroll sideways.
      const add = await entry.getByTestId('dict-add-btn-한국').boundingBox();
      expect((add?.x ?? 0) + (add?.width ?? 0)).toBeLessThanOrEqual(width + 1);
      const overflow = await page.evaluate(
        () => (document.scrollingElement ?? document.documentElement).scrollWidth - innerWidth,
      );
      expect(overflow, 'page must not scroll sideways').toBeLessThanOrEqual(1);
    });
  }

  test('large monitors widen Browse / Dictionary while study stays capped', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openKoreanDictionary(page);
    const browseMain = await page.locator('main').boundingBox();
    expect(browseMain?.width ?? 0).toBeGreaterThan(1100);

    await page.getByRole('button', { name: 'Study' }).first().click();
    await expect(page.getByTestId('study-card')).toBeVisible();
    const studyMain = await page.locator('main').boundingBox();
    expect(studyMain?.width ?? 0).toBeLessThanOrEqual(900);
  });
});
