import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  type CollectionState,
} from '../src/events/replay.ts';
import { createHlcState } from '../src/hlc.ts';
import { buildEventsFromCsv } from '../src/import/csv.ts';
import { BUILTIN_NOTE_TYPE_IDS, BUILTIN_NOTE_TYPES } from '../src/model/presets.ts';
import type { NoteType } from '../src/model/types.ts';
import { diffTabularSource } from '../src/sources/tabular.ts';

const KO = BUILTIN_NOTE_TYPES.find((nt) => nt.id === BUILTIN_NOTE_TYPE_IDS.VOCAB_KO) as NoteType;
const factory = createEventFactory('dev-o', 0, createHlcState('dev-o', 1000));

function importCsv(state: CollectionState, text: string, deckId = 'deck-o'): void {
  const { events } = buildEventsFromCsv(text, {
    deckId,
    noteType: KO,
    eventFactory: factory,
    nowMs: 2000,
    existingNotes: state.notes.values(),
  });
  applyEvents(state, events);
}

function refreshSheet(state: CollectionState, grid: string[][]): void {
  const { events } = diffTabularSource({
    deckId: 'deck-o',
    noteType: KO,
    state,
    eventFactory: factory,
    grid,
    identityMode: 'card_id',
    canWriteBack: true,
    nowMs: 2000,
  });
  applyEvents(state, events);
}

/** The words in the order new cards are studied. */
const inOrder = (state: CollectionState) =>
  [...state.notes.values()]
    .sort((a, b) => a.created_order - b.created_order)
    .map((n) => n.fields['word']);

describe('a later import into a deck', () => {
  it('is studied after the words already there', () => {
    const state = createEmptyState();
    importCsv(state, 'word,meaning\n하나,one\n둘,two\n');
    importCsv(state, 'word,meaning\n셋,three\n넷,four\n');
    expect(inOrder(state)).toEqual(['하나', '둘', '셋', '넷']);
  });

  it('leaves a word it updates where it was', () => {
    const state = createEmptyState();
    importCsv(state, 'Card ID,word,meaning\n1,하나,one\n2,둘,two\n');
    importCsv(state, 'Card ID,word,meaning\n3,셋,three\n1,하나,first\n');
    expect(inOrder(state)).toEqual(['하나', '둘', '셋']);
  });

  it('counts only the words of that deck', () => {
    const state = createEmptyState();
    importCsv(state, 'word,meaning\n하나,one\n둘,two\n', 'other');
    importCsv(state, 'word,meaning\n셋,three\n');
    const added = [...state.notes.values()].find((n) => n.deck_id === 'deck-o');
    expect(added?.created_order).toBe(0);
  });

  it.each([
    ['a file', (s: CollectionState) => importCsv(s, 'Card ID,word,meaning\n9,구,nine\n2,둘,2\n')],
    [
      'a linked sheet',
      (s: CollectionState) =>
        refreshSheet(s, [
          ['Card ID', 'word', 'meaning'],
          ['9', '구', 'nine'],
          ['2', '둘', '2'],
        ]),
    ],
  ])('leaves a word moved to another deck in its place when %s updates it', (_, again) => {
    const state = createEmptyState();
    importCsv(state, 'Card ID,word,meaning\n1,하나,one\n2,둘,two\n');
    const moved = [...state.notes.values()].find((n) => n.fields['word'] === '둘');
    if (!moved) throw new Error('no note');
    moved.deck_id = 'other';
    again(state);
    expect(state.notes.get(moved.id)?.created_order).toBe(1);
  });

  it('puts a row added to a linked sheet last, wherever it sits', () => {
    const state = createEmptyState();
    const header = ['Card ID', 'word', 'meaning'];
    const one = ['1', '하나', 'one'];
    const two = ['2', '둘', 'two'];
    refreshSheet(state, [header, one, two]);
    refreshSheet(state, [header, ['3', '셋', 'three'], one, two]);
    expect(inOrder(state)).toEqual(['하나', '둘', '셋']);
  });
});
