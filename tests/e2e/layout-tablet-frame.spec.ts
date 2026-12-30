import { expect, test, type Page } from '@playwright/test';
import { deckRow, openDeckOptions } from './helpers/library.ts';
import { keepSettingsOpen } from './helpers/settings.ts';

/**
 * Tablet device QA (Galaxy Tab S10 Lite, 1408 x 880 CSS px landscape, the Samsung taskbar as the
 * nav bar, safe-area insets top 30 / bottom 48 px):
 * - with the side rail the document never scrolls, only the content column does, so focusing the
 *   Library search can't leave the header under the status bar and the rail's footer stays on screen;
 * - nothing sits under the taskbar: the rail's footer and the Study card stay above the bottom inset.
 */

const INSETS = { top: 30, bottom: 48, left: 0, right: 0 };
const SIZES = [
  { width: 1408, height: 880 },
  { width: 880, height: 1408 },
] as const;

/** Emulates the tablet's safe-area insets (Chromium only; viewport-fit=cover is in index.html). */
async function emulateInsets(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: INSETS });
}

async function openRailTab(page: Page, name: string): Promise<void> {
  await page.getByLabel('Primary navigation').getByRole('button', { name, exact: true }).click();
}

async function documentScroll(page: Page) {
  return page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement;
    return { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop, innerHeight };
  });
}

async function expectAboveBottomInset(page: Page, testId: string): Promise<void> {
  const box = await page.getByTestId(testId).boundingBox();
  expect(box, testId).toBeTruthy();
  const { height } = page.viewportSize() ?? { height: 0 };
  // Soft: one run reports every element under the taskbar, not just the first.
  expect
    .soft((box?.y ?? 0) + (box?.height ?? 0), `${testId} clears the bottom inset`)
    .toBeLessThanOrEqual(height - INSETS.bottom + 1);
}

for (const viewport of SIZES) {
  test.describe(`tablet ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true });

    test('Library and Decks scroll inside the content column, never the document', async ({
      page,
    }) => {
      await emulateInsets(page);
      await page.goto(`/?device=frame${viewport.width}`);
      await expect(page.getByTestId('study-card')).toBeVisible();
      await expectAboveBottomInset(page, 'study-card');
      await expectAboveBottomInset(page, 'sidebar-sync-badge');

      // Decks with a deck's Options and the Import / Export panel open is taller than the screen in both orientations:
      // it scrolls inside the column while the document and the rail stay put.
      await openRailTab(page, 'Decks');
      await openDeckOptions(deckRow(page));
      await page.getByTestId('import-export-btn').click();
      await expect(page.locator('#import-export-region')).toBeVisible();
      let doc = await documentScroll(page);
      expect(doc.scrollHeight, 'Decks: the document must not scroll').toBeLessThanOrEqual(
        doc.innerHeight + 1,
      );
      const column = page.getByTestId('app-scroll');
      expect(await column.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      await column.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect.poll(() => column.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      expect((await documentScroll(page)).scrollTop).toBe(0);
      await expectAboveBottomInset(page, 'sidebar-sync-badge');

      // Focusing the Library search scrolled the whole document on the device.
      await openRailTab(page, 'Library');
      await expect(page.locator('main')).toHaveAttribute('data-tab', 'browse');
      doc = await documentScroll(page);
      expect(doc.scrollHeight, 'Library: the document must not scroll').toBeLessThanOrEqual(
        doc.innerHeight + 1,
      );
      await expectAboveBottomInset(page, 'sidebar-sync-badge');
      await page.getByLabel('Search notes by text or tag').focus();
      expect((await documentScroll(page)).scrollTop).toBe(0);
      const title = await page.getByRole('tablist', { name: 'Library mode' }).boundingBox();
      expect(title?.y ?? 0, 'the Library header stays below the status bar').toBeGreaterThanOrEqual(
        INSETS.top,
      );
    });
  });
}

test.describe('tablet 1408x880 Dictionary', () => {
  test.use({ viewport: SIZES[0], hasTouch: true });
  test.beforeEach(({ context }) => keepSettingsOpen(context));

  test('the sticky detail pane fits the column: its bottom clears the taskbar', async ({
    page,
  }) => {
    await emulateInsets(page);
    await page.goto('/?device=framedict');
    await expect(page.getByTestId('study-card')).toBeVisible();
    await openRailTab(page, 'Settings');
    await page.getByTestId('pack-install-btn-dict-krdict').click();
    await expect(page.getByTestId('pack-installed-badge-dict-krdict')).toBeVisible({
      timeout: 10_000,
    });
    await openRailTab(page, 'Library');
    await page.getByTestId('browse-tab-dictionary').click();
    await page.getByTestId('dictionary-search-input').fill('ㅎㄱ');
    const detail = page.getByTestId('dictionary-detail');
    await expect(detail.getByTestId('dict-detail-headword')).toHaveText('한국', {
      timeout: 5_000,
    });

    // Stand in for a long entry beside a long result list without building them: the pane grows
    // to its height cap, and the list keeps the pane stuck while the column scrolls past its top.
    for (const id of ['dictionary-detail', 'dictionary-results']) {
      await page.getByTestId(id).evaluate((el) => {
        const filler = document.createElement('div');
        filler.style.height = '3000px';
        filler.style.flexShrink = '0';
        el.append(filler);
      });
    }
    await page.getByTestId('app-scroll').evaluate((el) => {
      const pane = el.querySelector('[data-testid="dictionary-detail"]');
      el.scrollBy(0, (pane?.getBoundingClientRect().top ?? 0) + 200);
    });
    const box = await detail.boundingBox();
    expect(box?.y ?? 0, 'the pane sticks below the status bar').toBeGreaterThanOrEqual(INSETS.top);
    await expectAboveBottomInset(page, 'dictionary-detail');
  });
});
