// @vitest-environment happy-dom
// Library rows show each deck's unarchived note count from one memoized pass over the notes.
import {
  applyEvents,
  BUILTIN_NOTE_TYPE_IDS,
  createEmptyState,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activeNoteCountsByDeck } from '../src/library/deckCardCount.ts';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
  localStorage.clear();
});

/** Deck a: 3 notes, one archived. Deck b: 1 note. Deck c: none. */
function collection(): FlashEvent[] {
  const f = createEventFactory('dev-n', 0, createHlcState('dev-n', Date.UTC(2026, 11, 9)));
  const deck = (deck_id: string) =>
    f.create('DeckCreated', {
      deck_id,
      name: `Deck ${deck_id}`,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
    });
  const note = (deck_id: string, n: number) =>
    f.create('NoteUpserted', {
      note_id: `note-${deck_id}-${n}`,
      deck_id,
      source_key: `k${n}`,
      fields: { Korean: `단어${n}`, English: `word ${n}` },
    });
  return [
    deck('a'),
    deck('b'),
    deck('c'),
    note('a', 1),
    note('a', 2),
    note('a', 3),
    note('b', 1),
    f.create('NoteArchived', { note_id: 'note-a-2' }),
  ];
}

describe('activeNoteCountsByDeck', () => {
  it('counts unarchived notes per deck, as the per-row filter did', () => {
    const state = applyEvents(createEmptyState(), collection());
    const counts = activeNoteCountsByDeck(state);
    expect(Object.fromEntries(counts)).toEqual({ a: 2, b: 1 });
    for (const deckId of state.decks.keys()) {
      const filtered = [...state.notes.values()].filter(
        (n) => n.deck_id === deckId && !n.archived,
      ).length;
      expect(counts.get(deckId) ?? 0).toBe(filtered);
    }
  });
});

describe('Library deck rows', () => {
  it('show each deck note count', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      platform: createTestPlatform(createMemoryStorage()),
      initialEvents: collection(),
    });
    await whenLaunchCheckDone(10_000);
    const info = (id: string) =>
      document.querySelector(`[data-testid="deck-info-${id}"]`)?.textContent ?? '';
    await vi.waitFor(
      async () => {
        await flush(1);
        expect(info('c')).not.toBe('');
      },
      { timeout: 10_000, interval: 20 },
    );
    expect(info('a')).toContain('2 notes');
    expect(info('b')).toContain('1 notes');
    expect(info('c')).toContain('0 notes');
  });
});
