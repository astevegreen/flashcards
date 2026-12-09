// @vitest-environment happy-dom
// A Google Sheet picked with Decks › Link from Google Drive gets the column-mapping step, like a
// plain .csv/.xlsx: headers the importer doesn't know ("Passive Verb", "English Translation")
// are mapped by hand instead of every row being skipped and the deck left empty. The linked
// Sheet's Columns button reopens the step and re-imports the deck with the new mapping.
import type { Auth, PlatformServices } from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SourcesPanel } from '../src/components/SourcesPanel.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';

const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const SHEET = { id: 'sheet-passive', name: '피동사 - Korean Passive Verbs', mimeType: SHEET_MIME };
const GRID = [
  ['Passive Verb', 'Example 1', 'English Translation'],
  ['보이다', '산이 보여요.', 'to be seen'],
  ['들리다', '소리가 들려요.', 'to be heard'],
];

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

async function mountPanel() {
  const auth = {
    isConfigured: () => true,
    isConnected: async () => true,
    getValidAccessToken: async () => 'tok',
  } as unknown as Auth;
  const readSheet = vi.fn(async () => ({
    spreadsheetId: SHEET.id,
    title: SHEET.name,
    sheetTitle: 'Sheet1',
    sheetId: 0,
    tabs: [{ title: 'Sheet1', sheetId: 0 }],
    modifiedTime: '2026-12-04T10:00:00Z',
    readOnly: false,
    embeddedImageRows: [],
    values: GRID.map((row) => [...row]),
  }));
  const client = {
    getFileMetadata: async () => ({
      id: SHEET.id,
      name: SHEET.name,
      mimeType: SHEET_MIME,
      modifiedTime: '2026-12-04T10:00:00Z',
      canEdit: true,
    }),
    readSheet,
    writeSheetCells: async () => {},
  };
  const platform = createTestPlatform(createMemoryStorage(), {
    googleOAuthConfigured: true,
    googlePickerConfigured: true,
    getGoogleAuth: async () => auth,
    getGooglePicker: async () => ({ pickDriveFiles: async () => [SHEET] }) as never,
    getGoogleSourcesClient: async () => client as never,
  } as Partial<PlatformServices>);
  const onError = vi.fn();
  const onStatus = vi.fn();
  mounted = await mountWithApp(
    <SourcesPanel onStatusMessage={onStatus} onErrorMessage={onError} />,
    { platform },
  );
  await flush(6);
  return { m: mounted, readSheet, onError, onStatus };
}

async function waitFor<T>(find: () => T | null | undefined, what: string): Promise<T> {
  for (let i = 0; i < 150; i += 1) {
    const found = find();
    if (found) return found;
    await flush(1);
  }
  return must(find(), what);
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
  await flush(8);
}

async function choose(m: Mounted, column: number, value: string): Promise<void> {
  const select = must(
    m.container.querySelector<HTMLSelectElement>(`[data-testid="bring-map-target-${column}"]`),
    `column ${column} target`,
  );
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush(2);
}

function deckNotes(m: Mounted): Record<string, string>[] {
  return [...m.app().state.notes.values()]
    .filter((n) => !n.archived)
    .map((n) => ({ ...n.fields }))
    .sort((a, b) => ((a['word'] ?? '') < (b['word'] ?? '') ? -1 : 1));
}

/** Link from Google Drive → the Sheet's mapping step. */
async function openMapping(m: Mounted): Promise<void> {
  const linkBtn = await waitFor(
    () =>
      m.container.querySelector<HTMLButtonElement>(
        '[data-testid="link-google-source-btn"]:not([disabled])',
      ),
    'Link from Google Drive',
  );
  await click(linkBtn);
  await waitFor(
    () =>
      m.container.querySelector(
        '[data-testid="gdrive-link-mapping"] [data-testid="bring-map-target-0"]',
      ),
    'the Sheet mapping step',
  );
}

describe('linking a Google Sheet from the Sources panel', () => {
  it('shows the mapping step, guesses the columns, and imports every row', async () => {
    const { m, readSheet, onError } = await mountPanel();
    await openMapping(m);
    expect(readSheet).toHaveBeenCalledWith(SHEET.id);
    // The user is told before linking that each tab becomes its own deck.
    expect(m.container.querySelector('[data-testid="tabs-become-decks-notice"]')?.textContent).toBe(
      'Each tab becomes its own deck. This Sheet has one tab (“Sheet1”): 1 deck.',
    );
    // Nothing is linked before the mapping is confirmed.
    expect(m.app().state.decks.size).toBe(0);
    // Headers the importer doesn't know by name are guessed from their values.
    const targets = [0, 1, 2].map(
      (i) =>
        m.container.querySelector<HTMLSelectElement>(`[data-testid="bring-map-target-${i}"]`)
          ?.value,
    );
    expect(targets).toEqual(['field:word', 'field:example', 'field:meaning']);

    await click(
      must(m.container.querySelector<HTMLButtonElement>('[data-testid="gdrive-link-confirm-btn"]')),
    );
    await waitFor(() => (deckNotes(m).length === 2 ? true : null), 'the imported notes');

    expect(onError).not.toHaveBeenLastCalledWith(expect.stringMatching(/./));
    expect(deckNotes(m)).toEqual([
      { word: '들리다', example: '소리가 들려요.', meaning: 'to be heard' },
      { word: '보이다', example: '산이 보여요.', meaning: 'to be seen' },
    ]);
    const deck = must([...m.app().state.decks.values()][0], 'the linked deck');
    expect(deck.source?.kind).toBe('google_sheets');
    expect(deck.source?.column_map).toEqual([
      { header: 'Passive Verb', target: 'field:word' },
      { header: 'Example 1', target: 'field:example' },
      { header: 'English Translation', target: 'field:meaning' },
    ]);
    // The mapping step closed after linking.
    expect(m.container.querySelector('[data-testid="gdrive-file-link-panel"]')).toBeNull();
  }, 20_000);

  it('puts Link this file at the top beside Skip, above the columns and preview', async () => {
    // Owner, 6 Dec 2026: below the preview a tablet clipped it, and a picked Sheet was never linked.
    const { m } = await mountPanel();
    await openMapping(m);
    const link = must(
      m.container.querySelector<HTMLButtonElement>('[data-testid="gdrive-link-confirm-btn"]'),
    );
    const actions = must(m.container.querySelector('[data-testid="gdrive-link-actions"]'));
    expect(actions.contains(link)).toBe(true);
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Link this file',
      'Skip',
    ]);
    const before = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    for (const later of ['bring-map-target-0', 'bring-map-preview']) {
      expect(before(link, must(m.container.querySelector(`[data-testid="${later}"]`)))).toBe(true);
    }
    expect(link.disabled).toBe(false);
    expect(m.container.querySelector('[data-testid="gdrive-link-guard"]')).toBeNull();

    // A mapping with no front field disables it, and says why beside it.
    await choose(m, 0, 'ignore');
    expect(link.disabled).toBe(true);
    const guard = must(m.container.querySelector('[data-testid="gdrive-link-guard"]'));
    expect(actions.contains(guard)).toBe(true);
    expect(guard.textContent).toBe('Fix the column choices below first.');
  }, 20_000);

  it('Columns on a linked Sheet reopens the mapping and re-imports with the new one', async () => {
    const { m } = await mountPanel();
    await openMapping(m);
    await choose(m, 0, 'field:word');
    await choose(m, 1, 'ignore');
    await choose(m, 2, 'field:meaning');
    await click(
      must(m.container.querySelector<HTMLButtonElement>('[data-testid="gdrive-link-confirm-btn"]')),
    );
    await waitFor(() => (deckNotes(m).length === 2 ? true : null), 'the imported notes');
    expect(deckNotes(m)[0]).toEqual({ word: '들리다', meaning: 'to be heard' });

    const columns = await waitFor(
      () =>
        m.container.querySelector<HTMLButtonElement>(`[data-testid="source-columns-${SHEET.id}"]`),
      'the Columns button',
    );
    await click(columns);
    await waitFor(
      () => m.container.querySelector('[data-testid="bring-map-target-1"]'),
      'the mapping step again',
    );
    // The saved mapping is shown, and the deck already exists.
    expect(m.container.textContent).toContain('Already linked to the deck');
    await choose(m, 1, 'field:example');
    await click(
      must(m.container.querySelector<HTMLButtonElement>('[data-testid="gdrive-link-confirm-btn"]')),
    );
    await waitFor(
      () => (deckNotes(m)[0]?.['example'] ? true : null),
      'the re-imported example column',
    );

    expect(m.app().state.decks.size).toBe(1);
    expect(deckNotes(m)[0]).toEqual({
      word: '들리다',
      example: '소리가 들려요.',
      meaning: 'to be heard',
    });
  }, 20_000);
});
