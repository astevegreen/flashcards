// @vitest-environment happy-dom
// W13: the note editor warns about every linked deck kind, opens on its first field, and the
// Import tab keeps its height while a lazy panel loads.
import { type Note, type NoteType, type SourceRef } from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoteEditDialog } from '../src/components/NoteEditDialog.tsx';
import ImportExportPanel from '../src/library/ImportExportPanel.tsx';
import { mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';

// A panel that never finishes loading keeps the Suspense fallback on screen.
vi.mock('../src/import/BringMyCardsPanel.tsx', () => new Promise(() => undefined));

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

const byTestId = (m: Mounted, id: string) => m.container.querySelector(`[data-testid="${id}"]`);

function firstNote(m: Mounted): { note: Note; noteType: NoteType } {
  const { state } = m.app();
  for (const deck of state.decks.values()) {
    const note = [...state.notes.values()].find((n) => n.deck_id === deck.id);
    const noteType = state.noteTypes.get(deck.note_type_id);
    if (note && noteType) return { note, noteType };
  }
  throw new Error('no note in the sample collection');
}

describe('NoteEditDialog linked-deck banner and focus', () => {
  const kinds: SourceRef[] = [
    { kind: 'local_file', uri: 'cards.csv' },
    { kind: 'onedrive_file' },
    { kind: 'google_drive_file' },
    { kind: 'dropbox_file' },
    { kind: 'package', package_id: 'p', external_id: 'folder1:decks/p.flashpkg' },
    { kind: 'package_url', uri: 'https://example.com/p.flashpkg' },
    { kind: 'google_sheets', uri: 'https://example.com/not-a-sheet' },
  ];

  it.each(kinds)('warns that edits are replaced for a $kind deck', async (source) => {
    mounted = await mountWithApp(null, { initialEvents: sampleEvents() });
    const { note, noteType } = firstNote(mounted);
    await mounted.rerender(
      <NoteEditDialog
        note={note}
        noteType={noteType}
        deckSource={source}
        onSave={() => undefined}
        onClose={() => undefined}
      />,
    );
    expect(byTestId(mounted, 'linked-source-edit-banner')?.textContent).toMatch(
      /replaced the next time it refreshes/,
    );
  });

  it('shows no banner for a local or starter deck, and focuses the first field', async () => {
    mounted = await mountWithApp(null, { initialEvents: sampleEvents() });
    const { note, noteType } = firstNote(mounted);
    const render = (deckSource?: SourceRef) => (
      <NoteEditDialog
        note={note}
        noteType={noteType}
        deckSource={deckSource}
        onSave={() => undefined}
        onClose={() => undefined}
      />
    );
    await mounted.rerender(render({ kind: 'native' }));
    expect(byTestId(mounted, 'linked-source-edit-banner')).toBeNull();
    await mounted.rerender(render());
    expect(byTestId(mounted, 'linked-source-edit-banner')).toBeNull();
    // Packages that never refresh: a Library or cloud import (no folder link) and an Inbox one.
    await mounted.rerender(render({ kind: 'package', package_id: 'p' }));
    expect(byTestId(mounted, 'linked-source-edit-banner')).toBeNull();
    await mounted.rerender(
      render({ kind: 'package', package_id: 'p', external_id: 'folder1:Inbox/p.flashpkg' }),
    );
    expect(byTestId(mounted, 'linked-source-edit-banner')).toBeNull();
    const first = must(
      mounted.container.querySelector('dialog [data-testid^="field-input-"]'),
      'the first field',
    );
    expect(document.activeElement).toBe(first);
  });
});

describe('ImportExportPanel loading placeholder', () => {
  it('reserves the panel height while the spreadsheet import loads', async () => {
    const noop = async () => undefined;
    mounted = await mountWithApp(
      <ImportExportPanel
        initialTab="import"
        onImportFlashpkg={noop}
        onExportAll={noop}
        onExportDeck={noop}
        onExportScoped={noop}
        collectMediaBlobs={async () => new Map()}
        onStatus={() => undefined}
        onError={() => undefined}
      />,
      { initialEvents: sampleEvents() },
    );
    const loading = must(byTestId(mounted, 'bring-my-cards-loading'), 'the loading placeholder');
    expect(loading.className).toContain('min-h-[24rem]');
  });
});
