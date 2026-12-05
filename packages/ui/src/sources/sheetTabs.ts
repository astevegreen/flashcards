import type { GoogleSheetGrid, GoogleSourcesClient } from '@flash/platform';

/**
 * What linking a Google Sheet or importing an Excel workbook will make: each tab (sheet) with
 * anything in it becomes its own deck. Shared by every link and import step that shows the notice.
 */

function hasCells(values: readonly (readonly string[])[]): boolean {
  return values.some((row) => row.some((cell) => cell.trim() !== ''));
}

function quotedList(names: readonly string[]): string {
  return names.map((n) => `“${n}”`).join(', ');
}

/** The notice for a Google Sheet; `tabs` are its tab names when already read. */
export function sheetTabsNotice(tabs?: readonly string[]): string {
  const lead = 'Each tab becomes its own deck.';
  if (!tabs || tabs.length === 0) return `${lead} Tabs with nothing in them are skipped.`;
  if (tabs.length === 1) return `${lead} This Sheet has one tab (${quotedList(tabs)}): 1 deck.`;
  return `${lead} This Sheet has ${tabs.length} tabs (${quotedList(tabs)}): up to ${tabs.length} decks, one per tab with cards. Empty tabs are skipped.`;
}

/** The notice for an Excel workbook whose non-empty sheets are `sheets`. */
export function workbookSheetsNotice(sheets: readonly string[]): string {
  const lead = 'Each sheet becomes its own deck.';
  if (sheets.length <= 1) return lead;
  return `${lead} This workbook has ${sheets.length} sheets with cards (${quotedList(sheets)}): ${sheets.length} decks, one at a time below.`;
}

/**
 * Reads the tab a Sheet's link maps: the first tab with anything in it (the one whose deck keeps
 * the Sheet's deck id), so a Sheet whose first tab is blank still links. Throws when every tab is
 * empty.
 */
export async function readFirstFilledSheetTab(
  client: GoogleSourcesClient,
  fileId: string,
): Promise<GoogleSheetGrid> {
  const first = await client.readSheet(fileId);
  if (hasCells(first.values)) return first;
  for (const tab of first.tabs ?? []) {
    if (tab.sheetId === first.sheetId) continue;
    // One tab at a time, stopping at the first with cards.
    const grid = await client.readSheet(fileId, tab.title, tab.sheetId); // NOSONAR (S9382)
    if (hasCells(grid.values)) return { ...grid, tabs: first.tabs ?? [] };
  }
  throw new Error('Every tab of this Sheet is empty. Add a row of column names and your cards.');
}

/** Tab names a grid lists, or `undefined` when the client doesn't report them. */
export function sheetTabNames(grid: GoogleSheetGrid): string[] | undefined {
  return grid.tabs?.map((t) => t.title);
}
