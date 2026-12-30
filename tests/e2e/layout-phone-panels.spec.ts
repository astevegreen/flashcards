import { expect, test, type Locator, type Page } from '@playwright/test';
import { sidewaysOverflow } from './helpers/layout.ts';
import { deckRow, openLibrary } from './helpers/library.ts';
import { keepSettingsOpen } from './helpers/settings.ts';
import { pressInStudyMenu } from './helpers/study-menu.ts';

/**
 * The dialogs and panels at 320 px that no other phone layout spec opens: Settings' lazy panels
 * (backups, check with its results, linked sources, folders and presets, About & legal), the
 * archived decks and the delete-deck dialog, lesson pages, the export tab's category export, and
 * the study options. None may scroll the page sideways, sit past the screen's edge, or clip its
 * own content sideways.
 */

const WIDTH = 320;

test.use({ viewport: { width: WIDTH, height: 740 }, isMobile: true, hasTouch: true });
test.beforeEach(({ context }) => keepSettingsOpen(context));

async function expectFits(page: Page, panel: Locator, label: string): Promise<void> {
  await expect(panel, label).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  expect(await sidewaysOverflow(page), `${label}: page scrolls sideways`).toBeLessThanOrEqual(1);
  const box = await panel.boundingBox();
  expect(box?.x ?? -99, `${label}: left edge`).toBeGreaterThanOrEqual(-1);
  expect((box?.x ?? 0) + (box?.width ?? 999), `${label}: right edge`).toBeLessThanOrEqual(
    WIDTH + 1,
  );
  const clipped = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(clipped, `${label}: content wider than the panel`).toBeLessThanOrEqual(1);
}

async function goTab(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
}

test('Settings panels, lesson pages and export fit at 320 px', async ({ page }) => {
  await page.goto('/?device=panels320set');
  await expect(page.getByTestId('study-card')).toBeVisible();
  await goTab(page, 'Settings');

  const advanced = page.getByTestId('advanced-features-switch');
  if (!(await advanced.isChecked())) await advanced.check();
  await expectFits(page, page.getByTestId('backups-panel'), 'Backups');
  await expectFits(page, page.getByTestId('sources-panel'), 'Linked sources');

  const check = page.getByTestId('check-panel');
  await check.getByRole('button', { name: 'Check media' }).click();
  await expect(check.getByTestId('media-check-result')).toBeVisible();
  await check.getByRole('button', { name: 'Check database' }).click();
  await expect(check.getByTestId('database-check-result')).toBeVisible();
  await expectFits(page, check, 'Check collection, with results');

  await page.getByTestId('toggle-deck-organization-btn').click();
  await expectFits(page, page.getByTestId('deck-organization-panel'), 'Folders and presets');

  await page.getByTestId('about-legal-toggle').click();
  await expectFits(page, page.getByTestId('about-licenses-card'), 'About & legal');

  // Lesson pages show with Advanced features on; the export tab holds the category export.
  await openLibrary(page);
  await expectFits(page, page.getByTestId('pages-panel'), 'Lesson pages');
  const toggle = page.getByTestId('import-export-btn');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await page.getByTestId('import-export-tab-export').click();
  await expectFits(page, page.getByTestId('category-export-panel'), 'Category export');
});

test('archived decks and the delete-deck dialog fit at 320 px', async ({ page }) => {
  await page.goto('/?device=panels320del');
  await expect(page.getByTestId('study-card')).toBeVisible();
  await openLibrary(page);
  const row = deckRow(page);
  await row.getByRole('button', { name: 'Options' }).click();
  await row.locator('[data-testid^="archive-deck-btn-"]').click();

  await page.getByTestId('toggle-archived-decks-btn').click();
  const archived = page.getByTestId('archived-decks-panel');
  await expectFits(page, archived, 'Archived decks');

  await archived.locator('[data-testid^="delete-deck-btn-"]').first().click();
  await expectFits(page, page.getByTestId('delete-deck-dialog'), 'Delete deck dialog');
  await page.getByTestId('delete-deck-cancel').click();
  await expect(page.getByTestId('delete-deck-dialog')).toHaveCount(0);
});

test('the study options panel fits at 320 px', async ({ page }) => {
  await page.goto('/?device=panels320opts');
  await expect(page.getByTestId('study-card')).toBeVisible();
  await pressInStudyMenu(page, 'study-options-btn');
  await expectFits(page, page.getByTestId('study-options-panel'), 'Study options');
});
