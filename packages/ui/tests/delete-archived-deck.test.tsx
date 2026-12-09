// @vitest-environment happy-dom
// An archived deck's row under Decks › Archived Decks carries a red Delete button. It asks first
// (a lazy native dialog naming the deck and its card count); Delete deck emits `DeckDeleted` and
// the deck leaves the list for good, Cancel writes nothing.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
  localStorage.clear();
});

const DECK_ID = 'deck-old';
const NAME = 'Old words';

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

/** An archived deck with two notes, and one active deck. */
function collection(): FlashEvent[] {
  const f = createEventFactory('dev-d', 0, createHlcState('dev-d', Date.UTC(2026, 11, 1)));
  const deck = (deck_id: string, name: string) =>
    f.create('DeckCreated', {
      deck_id,
      name,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
    });
  const note = (n: number) =>
    f.create('NoteUpserted', {
      note_id: `note-${n}`,
      deck_id: DECK_ID,
      source_key: `k${n}`,
      fields: { Korean: `단어${n}`, English: `word ${n}` },
    });
  return [
    deck(DECK_ID, NAME),
    note(1),
    note(2),
    f.create('DeckSettingsChanged', { deck_id: DECK_ID, archived: true }),
    deck('deck-live', 'Live words'),
  ];
}

const dialog = () =>
  document.querySelector<HTMLDialogElement>('[data-testid="delete-deck-dialog"]');

async function openDeleteDialog() {
  const storage = createMemoryStorage();
  mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
    platform: createTestPlatform(storage),
    initialEvents: collection(),
  });
  const m = mounted;
  await whenLaunchCheckDone(10_000);
  await click(
    await settle(() =>
      must(
        m.container.querySelector<HTMLButtonElement>('[data-testid="toggle-archived-decks-btn"]'),
        'the archived toggle',
      ),
    ),
  );
  const del = await settle(() =>
    must(
      m.container.querySelector<HTMLButtonElement>(`[data-testid="delete-deck-btn-${DECK_ID}"]`),
      'the Delete button',
    ),
  );
  expect(del.textContent?.trim()).toBe('Delete');
  expect(m.container.querySelector(`[data-testid="restore-deck-btn-${DECK_ID}"]`)).not.toBeNull();
  await click(del);
  const asked = await settle(() => must(dialog(), 'the delete question'));
  return { m, asked, storage };
}

const deleted = (storage: { appended: FlashEvent[][] }) =>
  storage.appended.flat().filter((e) => e.type === 'DeckDeleted');

describe('deleting an archived deck', () => {
  it('Delete deck removes the deck from the list and from the collection', async () => {
    const { m, asked, storage } = await openDeleteDialog();
    expect(asked.textContent).toContain(`Delete “${NAME}” permanently?`);
    expect(asked.textContent).toContain('its 2 cards and their review history');
    expect(asked.textContent).toContain('every synced device');

    await click(
      must(asked.querySelector<HTMLButtonElement>('[data-testid="delete-deck-confirm"]')),
    );
    await settle(() =>
      expect(m.container.querySelector(`[data-testid="archived-deck-row-${DECK_ID}"]`)).toBeNull(),
    );
    expect(m.app().state.decks.has(DECK_ID)).toBe(false);
    expect(m.app().state.notes.has('note-1')).toBe(false);
    expect(m.app().state.decks.has('deck-live')).toBe(true);
    expect(m.container.querySelector('[data-testid="library-status"]')?.textContent).toBe(
      `Deleted “${NAME}”.`,
    );
    await settle(() => expect(deleted(storage)).toHaveLength(1));
    expect(deleted(storage)[0]?.payload).toEqual({ deck_id: DECK_ID });
  }, 30_000);

  it('Cancel writes nothing and keeps the deck', async () => {
    const { m, asked, storage } = await openDeleteDialog();
    await click(must(asked.querySelector<HTMLButtonElement>('[data-testid="delete-deck-cancel"]')));
    await settle(() => expect(dialog()).toBeNull());
    await flush();
    expect(deleted(storage)).toHaveLength(0);
    expect(m.app().state.decks.has(DECK_ID)).toBe(true);
    expect(
      m.container.querySelector(`[data-testid="archived-deck-row-${DECK_ID}"]`),
    ).not.toBeNull();
    expect(m.container.querySelector('[data-testid="library-status"]')).toBeNull();
  }, 30_000);
});
