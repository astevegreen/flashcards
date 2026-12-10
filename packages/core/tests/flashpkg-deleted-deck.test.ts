import { describe, expect, it } from 'vitest';
import { applyEvents, createEventFactory, replayAllEvents } from '../src/events/replay.ts';
import { createHlcState } from '../src/hlc.ts';
import { exportFlashpkg, importFlashpkg } from '../src/import/flashpkg.ts';

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);
const PACKAGE_ID = 'pkg:deleted-deck-test';

/** A package with one deck, imported once, then archived and deleted (`DeckDeleted`). */
function deletedPackageDeck() {
  const author = createEventFactory('dev-author', 0, createHlcState('dev-author', T0));
  const authored = replayAllEvents([
    author.create(
      'DeckCreated',
      { deck_id: 'deck-src', name: 'Words', note_type_id: 'preset:vocab-ko', language: 'ko' },
      T0,
    ),
    author.create(
      'NoteUpserted',
      {
        note_id: 'n1',
        deck_id: 'deck-src',
        source_key: 'k1',
        fields: { word: '나무', meaning: 'tree' },
        tags: [],
        provenance: { source: 'import', reviewed: true },
        created_order: 0,
      },
      T0 + 1,
    ),
  ]);
  const pkg = exportFlashpkg(authored, { deckId: 'deck-src', packageId: PACKAGE_ID });
  const user = createEventFactory('dev-user', 0, createHlcState('dev-user', T0 + 10_000));
  const first = importFlashpkg(pkg, replayAllEvents([]), user, { nowMs: T0 + 10_000 });
  let state = replayAllEvents(first.events);
  const deckId = [...state.decks.keys()][0];
  if (!deckId) throw new Error('no deck imported');
  state = applyEvents(state, [
    user.create('DeckSettingsChanged', { deck_id: deckId, archived: true }, T0 + 11_000),
    user.create('DeckDeleted', { deck_id: deckId }, T0 + 12_000),
  ]);
  expect(state.deletedDecks.has(deckId)).toBe(true);
  return { pkg, state, user, deckId };
}

describe('importFlashpkg and a deck the user deleted', () => {
  it('leaves it deleted on a refresh (leaveDeletedDecks), with a warning', () => {
    const { pkg, state, user, deckId } = deletedPackageDeck();
    const res = importFlashpkg(pkg, state, user, {
      nowMs: T0 + 20_000,
      archiveRemovedOnUpgrade: true,
      leaveDeletedDecks: true,
    });
    expect(res.events.filter((e) => e.type === 'DeckCreated' || e.type === 'NoteUpserted')).toEqual(
      [],
    );
    expect(res.decksImported).toBe(0);
    expect(res.warnings).toEqual([
      { code: 'deck_deleted', message: expect.stringContaining('"Words" was deleted') },
    ]);
    const after = applyEvents(state, res.events);
    expect(after.decks.has(deckId)).toBe(false);
    expect(after.deletedDecks.has(deckId)).toBe(true);
  });

  it('brings it back on an import or a link (no leaveDeletedDecks)', () => {
    const { pkg, state, user, deckId } = deletedPackageDeck();
    const res = importFlashpkg(pkg, state, user, { nowMs: T0 + 20_000 });
    expect(res.warnings).toEqual([]);
    const after = applyEvents(state, res.events);
    expect(after.decks.get(deckId)?.name).toBe('Words');
    expect([...after.notes.values()].filter((n) => n.deck_id === deckId)).toHaveLength(1);
  });
});
