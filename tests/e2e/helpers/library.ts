import { expect, type Locator, type Page } from '@playwright/test';

/** The Korean sample deck every fresh device starts with. */
export const KO_DECK = 'Korean Core + Hanja';

/** Opens the Library screen and waits for it. */
export async function openLibrary(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Decks' }).first().click();
  await expect(page.getByTestId('import-export-btn')).toBeVisible();
}

/** Loads the app on a fresh device id, waits for the first card, then opens the Library. */
export async function startInLibrary(page: Page, device: string): Promise<void> {
  await page.goto(`/?device=${device}`);
  await expect(page.getByTestId('study-card')).toBeVisible();
  await openLibrary(page);
}

/** The Library row of the deck named `name`. */
export function deckRow(page: Page, name = KO_DECK): Locator {
  return page.locator('[data-testid^="deck-row-"]', { hasText: name });
}

/**
 * Creates an empty deck from Decks › Import / Export / Create › Create (opening the Decks screen
 * and the panel as needed), then waits for its status line.
 */
export async function createDeck(page: Page, name: string): Promise<void> {
  const toggle = page.getByTestId('import-export-btn');
  if (!(await toggle.isVisible())) await openLibrary(page);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await page.getByTestId('import-export-tab-create').click();
  await page.getByTestId('create-deck-name').fill(name);
  await page.getByTestId('create-deck-btn').click();
}

/** Opens Settings and waits for its Linked sources card (shown with Advanced features on). */
export async function openLinkedSources(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const panel = page.getByTestId('sources-panel');
  await expect(panel).toBeVisible();
  return panel;
}

/** Opens Settings › Folders and option presets, expanded. */
export async function openFolderSettings(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const toggle = page.getByTestId('toggle-deck-organization-btn');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  return page.getByTestId('deck-organization-panel');
}

/** Opens a deck row's "More options" disclosure (target retention, day start, optimizer). */
export async function openMoreOptions(row: Locator): Promise<void> {
  const details = row.locator('[data-testid^="deck-more-options-"]');
  if ((await details.getAttribute('open')) === null)
    await details.locator(':scope > summary').click();
  await expect(details).toHaveAttribute('open', '');
}

/**
 * Measures the import panel's box while its lazy chunk is still loading, and returns a check that
 * the panel later keeps that width, stays within the 36rem height cap (max-h-[36rem]) and does not
 * scroll the page sideways.
 */
export async function measureImportRegion(page: Page): Promise<() => Promise<void>> {
  const region = page.locator('#import-export-region');
  const size = async () => {
    const box = await region.boundingBox();
    return box && { width: box.width, height: box.height };
  };
  const fallback = await size();
  expect(fallback?.height).toBeGreaterThan(0);
  return async () => {
    const now = await size();
    expect(now?.width).toBe(fallback?.width);
    expect(now?.height ?? 0).toBeGreaterThan(0);
    expect(now?.height ?? 0).toBeLessThanOrEqual(36 * 16 + 1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  };
}
