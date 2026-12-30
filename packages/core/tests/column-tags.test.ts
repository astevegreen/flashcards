// An imported column keeps its name: 3 in a "Lesson" column is stored as `Lesson::3`.
import { describe, expect, it } from 'vitest';
import { applyEvents, createEmptyState, createEventFactory } from '../src/events/replay.ts';
import { createHlcState } from '../src/hlc.ts';
import {
  applyColumnTargets,
  decodeColumnTarget,
  encodeColumnTarget,
  guessColumnMapping,
  resolveSourceColumnMap,
  toSourceColumnMap,
  type ColumnTarget,
} from '../src/import/column-mapping.ts';
import { columnTagParent, columnTags } from '../src/import/column-tags.ts';
import { buildEventsFromCsv } from '../src/import/csv.ts';
import { exportCsv } from '../src/import/csv-export.ts';
import { BUILTIN_NOTE_TYPE_IDS, BUILTIN_NOTE_TYPES } from '../src/model/presets.ts';
import type { NoteType, SourceColumnMapping } from '../src/model/types.ts';
import { diffTabularSource } from '../src/sources/tabular.ts';

const KO = BUILTIN_NOTE_TYPES.find((nt) => nt.id === BUILTIN_NOTE_TYPE_IDS.VOCAB_KO) as NoteType;
const DECK = 'deck-1';
const HEADERS = ['Card ID', 'Word', 'Meaning', 'Lesson'];
const field = (fieldKey: string): ColumnTarget => ({ kind: 'field', fieldKey });
const targets = (lesson: ColumnTarget): ColumnTarget[] => [
  { kind: 'card_id' },
  field('word'),
  field('meaning'),
  lesson,
];
const NAMED = targets({ kind: 'tags', parent: 'Lesson' });
const PLAIN = targets({ kind: 'tags' });

function collection() {
  const factory = createEventFactory('dev', 0, createHlcState('dev', 1000));
  const state = createEmptyState();
  applyEvents(state, [
    factory.create(
      'DeckCreated',
      { deck_id: DECK, name: 'D', note_type_id: KO.id, language: 'ko', created_at: 1000 },
      1000,
    ),
  ]);
  const tags = () =>
    Object.fromEntries([...state.notes.values()].map((n) => [n.source_key, n.tags]));
  const importCsv = (rows: string[], columns: ColumnTarget[]) => {
    const { events } = buildEventsFromCsv([HEADERS.join(','), ...rows].join('\n'), {
      deckId: DECK,
      noteType: KO,
      eventFactory: factory,
      existingNotes: state.notes.values(),
      columns,
      nowMs: 2000,
    });
    applyEvents(state, events);
  };
  const refresh = (rows: string[], columnMap: SourceColumnMapping[]) => {
    const { events, stats } = diffTabularSource({
      deckId: DECK,
      noteType: KO,
      state,
      eventFactory: factory,
      grid: [HEADERS, ...rows.map((r) => r.split(','))],
      identityMode: 'card_id',
      canWriteBack: false,
      columnMap,
      nowMs: 3000,
    });
    applyEvents(state, events);
    return stats;
  };
  const moveAway = () => {
    const events = [...state.notes.values()].map((note) =>
      factory.create(
        'NoteUpserted',
        {
          note_id: note.id,
          deck_id: 'deck-2',
          source_key: note.source_key,
          fields: note.fields,
          tags: note.tags,
          provenance: note.provenance,
          created_order: note.created_order,
        },
        2500,
      ),
    );
    applyEvents(state, events);
    expect([...state.notes.values()].every((n) => n.deck_id === 'deck-2')).toBe(true);
  };
  return { state, tags, importCsv, refresh, moveAway };
}

describe('columnTagParent', () => {
  it.each([
    ['Lesson', 'Lesson'],
    [' level ', 'level'],
    ['Topic 1', 'Topic'],
    ['Topic_2', 'Topic'],
    ['Lesson-2', 'Lesson'],
    ['Lesson (2)', 'Lesson'],
    ['Part-of-Speech', 'Part-of-Speech'],
    ['part_of_speech', 'part of speech'],
    ['주제', '주제'],
    ['Semester', 'Semester'],
    ['HSK 3', 'HSK 3'],
    ['Unit: a, b; c', 'Unit a b c'],
    ['Book::Unit', 'Book Unit'],
  ])('keeps %j as %j', (header, parent) => {
    expect(columnTagParent(header)).toBe(parent);
  });

  it.each([
    'Tags',
    'tag',
    'Category',
    'category1',
    'Category 12',
    '태그',
    'Labels',
    'カテゴリー',
    '분류',
    'タグ',
    '标签',
    '',
    ' :: ',
  ])('has none for %j', (header) => {
    expect(columnTagParent(header)).toBeUndefined();
  });
});

describe('columnTags', () => {
  it('puts each value of a cell under the column, and skips blanks', () => {
    expect(columnTags('3, 4;;', 'Lesson')).toEqual(['Lesson::3', 'Lesson::4']);
    expect(columnTags('Food::Fruit', 'Topic')).toEqual(['Topic::Food::Fruit']);
    expect(columnTags('3, 4', undefined)).toEqual(['3', '4']);
  });

  it('does not repeat a parent the value already has', () => {
    expect(columnTags('lesson::3', 'Lesson')).toEqual(['lesson::3']);
  });

  it('keeps a plain tag the note already has', () => {
    expect(columnTags('3, 4', 'Lesson', ['3'])).toEqual(['3', 'Lesson::4']);
    expect(columnTags('3', 'Lesson', ['3', 'lesson::3'])).toEqual(['Lesson::3']);
  });
});

describe('a mapping with a named tag column', () => {
  it('is guessed from the header, and only with a header row', () => {
    const grid = [
      ['Word', 'Meaning', 'Lesson', 'Category 1', 'Semester'],
      ...['나무', '하늘', '물', '불'].map((w, i) => [w, `m${i}`, '3', 'nature', 'spring']),
    ];
    const guess = guessColumnMapping(grid, KO);
    expect(guess.columns.map((c) => encodeColumnTarget(c.target))).toEqual([
      'field:word',
      'field:meaning',
      'tags:Lesson',
      'tags',
      'tags:Semester',
    ]);
    const row = applyColumnTargets(
      grid[1] ?? [],
      grid[0] ?? [],
      guess.columns.map((c) => c.target),
      KO,
    );
    expect(row.tags).toEqual(['Lesson::3', 'nature', 'Semester::spring']);
    const headerless = guessColumnMapping(grid.slice(1), KO, { hasHeaderRow: false });
    expect(headerless.columns[2]?.target).toEqual({ kind: 'tags' });
  });

  it('is offered for any column, also one that is not guessed as tags', () => {
    const guess = guessColumnMapping(
      [
        ['Word', 'Source'],
        ['나무', 'book'],
      ],
      KO,
    );
    expect(guess.columns[1]?.tagParent).toBe('Source');
  });

  it('round-trips as text', () => {
    const target: ColumnTarget = { kind: 'tags', parent: 'Lesson' };
    expect(decodeColumnTarget(encodeColumnTarget(target), KO)).toEqual(target);
    expect(decodeColumnTarget('tags:', KO)).toEqual({ kind: 'tags' });
  });

  it('is stored so that an older version still reads the column as tags', () => {
    const stored = toSourceColumnMap(HEADERS, NAMED);
    expect(stored[3]).toEqual({ header: 'Lesson', target: 'tags', tag_parent: 'Lesson' });
    expect(resolveSourceColumnMap(HEADERS, stored, KO)).toEqual(NAMED);
    expect(toSourceColumnMap(HEADERS, PLAIN)[3]).toEqual({ header: 'Lesson', target: 'tags' });
  });
});

describe('importing', () => {
  it('names the tags of new cards, and leaves cards already there as they were', () => {
    const { state, tags, importCsv } = collection();
    importCsv(['a,나무,tree,3'], PLAIN);
    importCsv(['a,나무,tree,3', 'b,물,water,3'], NAMED);
    expect(tags()).toEqual({ a: ['3'], b: ['Lesson::3'] });
    expect(state.notes.size).toBe(2);
  });

  it('does not retag a card that was moved to another deck', () => {
    const { tags, importCsv, moveAway } = collection();
    importCsv(['a,나무,tree,3'], PLAIN);
    moveAway();
    importCsv(['a,나무,tree,3'], NAMED);
    expect(tags()).toEqual({ a: ['3'] });
  });

  it('survives an export and import', () => {
    const { state, tags, importCsv } = collection();
    importCsv(['a,나무,tree,3'], NAMED);
    const csv = exportCsv(state, { deckId: DECK }).text;
    const { events } = buildEventsFromCsv(csv, {
      deckId: DECK,
      noteType: KO,
      eventFactory: createEventFactory('dev2', 0, createHlcState('dev2', 5000)),
      existingNotes: state.notes.values(),
      nowMs: 5000,
    });
    applyEvents(state, events);
    expect(tags()).toEqual({ a: ['Lesson::3'] });
  });

  it('without a mapping, reads named columns as tags only when asked', () => {
    const run = (namedTagColumns: boolean) =>
      buildEventsFromCsv('Word,Lesson,Mystery\n나무,3,x', {
        deckId: DECK,
        noteType: KO,
        eventFactory: createEventFactory('dev', 0, createHlcState('dev', 1000)),
        nowMs: 1000,
        namedTagColumns,
      });
    const asked = run(true);
    expect(asked.warnings.map((w) => w.header)).toEqual(['Mystery']);
    expect(asked.events[0]?.payload).toMatchObject({ tags: ['Lesson::3'] });
    const usual = run(false);
    expect(usual.warnings.map((w) => w.header)).toEqual(['Lesson', 'Mystery']);
    expect(usual.events[0]?.payload).toMatchObject({ tags: [] });
  });
});

describe('a linked sheet', () => {
  it('linked before column names were kept, changes nothing on refresh', () => {
    const { tags, refresh } = collection();
    const old = [...toSourceColumnMap(HEADERS, PLAIN)];
    refresh(['a,나무,tree,3'], old);
    expect(refresh(['a,나무,tree,3', 'b,물,water,4'], old)).toMatchObject({
      unchanged: 1,
      updated: 0,
      added: 1,
    });
    expect(tags()).toEqual({ a: ['3'], b: ['4'] });
  });

  it('linked now, names its tags, and stays quiet on refresh', () => {
    const { tags, refresh } = collection();
    const map = toSourceColumnMap(HEADERS, NAMED);
    refresh(['a,나무,tree,3'], map);
    expect(tags()).toEqual({ a: ['Lesson::3'] });
    expect(refresh(['a,나무,tree,3'], map)).toMatchObject({ unchanged: 1, updated: 0 });
    refresh(['a,나무,tree,4'], map);
    expect(tags()).toEqual({ a: ['Lesson::4'] });
  });

  it('linked again with names, does not retag a card that was moved to another deck', () => {
    const { tags, refresh, moveAway } = collection();
    refresh(['a,나무,tree,3'], toSourceColumnMap(HEADERS, PLAIN));
    moveAway();
    refresh(['a,나무,tree,3'], toSourceColumnMap(HEADERS, NAMED));
    expect(tags()).toEqual({ a: ['3'] });
  });

  it('linked again with names, does not retag the cards it already has', () => {
    const { tags, refresh } = collection();
    refresh(['a,나무,tree,3'], toSourceColumnMap(HEADERS, PLAIN));
    const map = toSourceColumnMap(HEADERS, NAMED);
    expect(refresh(['a,나무,tree,3', 'b,물,water,3'], map)).toMatchObject({ unchanged: 1 });
    expect(tags()).toEqual({ a: ['3'], b: ['Lesson::3'] });
  });
});
