import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  type CollectionState,
} from '../src/events/replay.ts';
import type { FlashEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { Deck } from '../src/model/types.ts';
import {
  createDeckDuplicateIndex,
  isNewNoteBlank,
  newNoteRequiredFields,
  planNewNote,
} from '../src/notes/new-note.ts';
import { buildStudyQueue } from '../src/study/queue.ts';

const BASE = Date.UTC(2026, 11, 4, 1, 0, 0);
const KO = BUILTIN_NOTE_TYPE_IDS.VOCAB_KO;

function setup() {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', BASE));
  let t = BASE;
  const tick = () => {
    t += 1;
    return t;
  };
  const note = (deckId: string, key: string, fields: Record<string, string>) =>
    f.create(
      'NoteUpserted',
      { note_id: deriveNoteId(deckId, key), deck_id: deckId, source_key: key, fields },
      tick(),
    );
  const events: FlashEvent[] = [
    f.create(
      'DeckCreated',
      { deck_id: 'ko', name: 'My Korean', note_type_id: KO, language: 'ko' },
      tick(),
    ),
    f.create(
      'DeckCreated',
      {
        deck_id: 'ko-both',
        name: 'Both ways',
        note_type_id: KO,
        language: 'ko',
        settings: {
          enabled_layout_ids: ['layout:vocab-ko:recognition', 'layout:vocab-ko:production'],
        },
      },
      tick(),
    ),
    f.create(
      'DeckCreated',
      { deck_id: 'old', name: 'Old', note_type_id: KO, language: 'ko' },
      tick(),
    ),
    f.create('DeckSettingsChanged', { deck_id: 'old', archived: true }, tick()),
    note('ko', 'a', { word: '{學校|학교}', meaning: 'school' }),
    note('ko', 'gone', { word: '물', meaning: 'water' }),
    f.create('NoteArchived', { note_id: deriveNoteId('ko', 'gone') }, tick()),
  ];
  return { state: applyEvents(createEmptyState(), events), factory: f, tick };
}

function deckOf(state: CollectionState, id: string): Deck {
  const deck = state.decks.get(id);
  if (!deck) throw new Error(`no deck ${id}`);
  return deck;
}

describe('newNoteRequiredFields', () => {
  it('lists the front fields of the deck’s enabled layouts, in field order', () => {
    const { state } = setup();
    expect(newNoteRequiredFields(state, deckOf(state, 'ko'))).toEqual(['word']);
    expect(newNoteRequiredFields(state, deckOf(state, 'ko-both'))).toEqual(['word', 'meaning']);
  });

  it('falls back to the key field when no layout is enabled', () => {
    const { state } = setup();
    const deck = deckOf(state, 'ko');
    const none = { ...deck, settings: { ...deck.settings, enabled_layout_ids: [] } };
    expect(newNoteRequiredFields(state, none)).toEqual(['word']);
  });

  it('treats whitespace as empty', () => {
    expect(isNewNoteBlank(['word', 'meaning'], { word: '  ', meaning: '' })).toBe(true);
    expect(isNewNoteBlank(['word', 'meaning'], { meaning: 'x' })).toBe(false);
    expect(isNewNoteBlank(['word'], { notes: 'only notes' })).toBe(true);
  });
});

describe('planNewNote', () => {
  it('builds a NoteUpserted for the deck with only the filled note type fields, trimmed', () => {
    const { state } = setup();
    const plan = planNewNote(state, {
      deckId: 'ko',
      fields: {
        word: ' 사과 ',
        meaning: 'apple\n',
        example: '  ',
        bogus: 'x',
        speech_override: '사과',
      },
      tags: [' fruit ', 'Fruit', 'food'],
      sourceKey: 'typed-1',
      nowMs: BASE + 100,
    });
    expect(plan).toEqual({
      ok: true,
      payload: {
        note_id: deriveNoteId('ko', 'typed-1'),
        deck_id: 'ko',
        source_key: 'typed-1',
        fields: { word: '사과', meaning: 'apple', speech_override: '사과' },
        tags: ['fruit', 'food'],
        provenance: { source: 'user', reviewed: true },
        created_order: BASE + 100,
      },
      duplicateNoteId: undefined,
    });
  });

  it('refuses a note whose required fields are all empty', () => {
    const { state } = setup();
    const input = { deckId: 'ko-both', tags: [], sourceKey: 'k', nowMs: BASE };
    expect(
      planNewNote(state, { ...input, fields: { word: ' ', meaning: '', notes: 'n' } }),
    ).toEqual({ ok: false, error: 'blank', requiredFields: ['word', 'meaning'] });
    // One front field is enough.
    expect(planNewNote(state, { ...input, fields: { meaning: 'tree' } }).ok).toBe(true);
  });

  it('refuses an unknown or archived deck', () => {
    const { state } = setup();
    for (const deckId of ['nope', 'old']) {
      expect(
        planNewNote(state, { deckId, fields: { word: 'x' }, tags: [], sourceKey: 'k', nowMs: 0 }),
      ).toEqual({ ok: false, error: 'unknown_deck' });
    }
  });

  it('flags a same-deck duplicate of the key field without refusing it', () => {
    const { state } = setup();
    // Hanja ruby, spacing and NFD Hangul still match `{學校|학교}`; other decks and archived notes don't.
    const plan = planNewNote(state, {
      deckId: 'ko',
      fields: { word: ` ${'학교'.normalize('NFD')} ` },
      tags: [],
      sourceKey: 'k',
      nowMs: BASE,
    });
    expect(plan.ok && plan.duplicateNoteId).toBe(deriveNoteId('ko', 'a'));
    const index = createDeckDuplicateIndex(state, 'ko');
    expect(index.keyField).toBe('word');
    expect(index.find({ word: '물' })).toBeUndefined();
    expect(index.find({ word: '' })).toBeUndefined();
    expect(createDeckDuplicateIndex(state, 'ko-both').find({ word: '학교' })).toBeUndefined();
    expect(createDeckDuplicateIndex(state, 'nope')).toMatchObject({ keyField: undefined });
  });

  it('applied as an event, makes a new card in the deck’s study queue', () => {
    const { state, factory, tick } = setup();
    const nowMs = tick();
    const plan = planNewNote(state, {
      deckId: 'ko',
      fields: { word: '나무', meaning: 'tree' },
      tags: [],
      sourceKey: 'typed-2',
      nowMs,
    });
    if (!plan.ok) throw new Error('expected a plan');
    const next = applyEvents(state, [factory.create('NoteUpserted', plan.payload, nowMs)]);
    const noteId = deriveNoteId('ko', 'typed-2');
    expect(next.notes.get(noteId)?.fields).toEqual({ word: '나무', meaning: 'tree' });
    const cardIds = [...(next.cardIdsByNote.get(noteId) ?? [])];
    expect(cardIds).toHaveLength(1);
    const queue = buildStudyQueue(next, { deckId: 'ko', nowMs, tzOffsetMinutes: 0 });
    expect(queue.queue.map((c) => c.id)).toContain(cardIds[0]);
    expect(queue.counts.new).toBe(2);
  });

  it('goes to the end of the deck’s new-card queue, after the cards already there', () => {
    const { state, factory, tick } = setup();
    // Two more imported notes (CSV rows carry small created_order values), so the typed card
    // has several new cards to sort after, whatever their ids.
    const imported = applyEvents(state, [
      factory.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId('ko', 'b'),
          deck_id: 'ko',
          source_key: 'b',
          fields: { word: '책', meaning: 'book' },
          created_order: 1,
        },
        tick(),
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId('ko', 'c'),
          deck_id: 'ko',
          source_key: 'c',
          fields: { word: '집', meaning: 'house' },
          created_order: 2,
        },
        tick(),
      ),
    ]);
    const nowMs = tick();
    const plan = planNewNote(imported, {
      deckId: 'ko',
      fields: { word: '나무', meaning: 'tree' },
      tags: [],
      sourceKey: 'typed-3',
      nowMs,
    });
    if (!plan.ok) throw new Error('expected a plan');
    const next = applyEvents(imported, [factory.create('NoteUpserted', plan.payload, nowMs)]);
    const cardOf = (key: string) => [...(next.cardIdsByNote.get(deriveNoteId('ko', key)) ?? [])];
    const queue = buildStudyQueue(next, { deckId: 'ko', nowMs, tzOffsetMinutes: 0 });
    const newIds = queue.queue.filter((c) => c.schedule.reps === 0).map((c) => c.id);
    expect(queue.counts.new).toBe(4);
    expect(newIds).toEqual([...cardOf('a'), ...cardOf('b'), ...cardOf('c'), ...cardOf('typed-3')]);
  });
});
