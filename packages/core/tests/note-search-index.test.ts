import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  createNoteSearchIndex,
  noteMatchesSearchText,
  BUILTIN_NOTE_TYPE_IDS,
} from '../src/index.ts';

function buildSearchFixtureNotes() {
  const state = createEmptyState();
  const factory = createEventFactory('dev-search', 0, createHlcState('dev-search', 1_000));
  const deckId = 'deck-search-test';
  applyEvents(state, [
    factory.create(
      'DeckCreated',
      {
        deck_id: deckId,
        name: 'Mixed CJK',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_JA,
        language: 'ja',
        created_at: 1_000,
      },
      1_000,
    ),
    factory.create(
      'NoteUpserted',
      {
        note_id: 'n-ja-ruby',
        deck_id: deckId,
        source_key: 'ja-1',
        fields: {
          word: '私[わたし]は日本[にほん]へ行[い]く',
          meaning: 'I go to Japan',
        },
        tags: ['JLPT::N5', 'grammar'],
        provenance: { source: 'user', reviewed: true },
        created_order: 0,
      },
      1_001,
    ),
    factory.create(
      'NoteUpserted',
      {
        note_id: 'n-ko-hanja',
        deck_id: deckId,
        source_key: 'ko-1',
        fields: {
          word: '학교 (學校)',
          meaning: 'school; academy',
        },
        tags: ['TOPIK::1', '한국어'],
        provenance: { source: 'user', reviewed: true },
        created_order: 1,
      },
      1_002,
    ),
    factory.create(
      'NoteUpserted',
      {
        note_id: 'n-cloze',
        deck_id: deckId,
        source_key: 'clz-1',
        fields: {
          word: '{{c1::食[た]べる::verb}}ことは楽[たの]しい',
          meaning: 'Eating is fun',
        },
        tags: ['jlpt::n4'],
        provenance: { source: 'user', reviewed: true },
        created_order: 2,
      },
      1_003,
    ),
  ]);
  return [...state.notes.values()];
}

describe('createNoteSearchIndex', () => {
  it('matches noteMatchesSearchText identically across ASCII, CJK, ruby, cloze, IME NFKC, and #tag queries', () => {
    const notes = buildSearchFixtureNotes();
    const index = createNoteSearchIndex(notes);

    const queries = [
      '',
      '   ',
      'school',
      'ACADEMY',
      'ＡＣＡＤＥＭＹ', // full-width NFKC
      '학교',
      '學校',
      '私は日本', // ruby bases
      'わたしはにほん', // ruby readings
      '食べることは楽しい', // cloze + ruby bases
      'たべることはたのしい', // cloze + ruby readings
      '#jlpt',
      '#JLPT::N5',
      '＃jlpt::n4', // full-width hash NFKC
      '#',
      '한국어',
      'nomatch-xyz',
      'school\0academy', // null-byte fallback
    ];

    for (const q of queries) {
      const expected = notes.filter((n) => noteMatchesSearchText(n, q)).map((n) => n.id);
      const actual = index.filter(q).map((n) => n.id);
      expect(actual, `query "${q}"`).toEqual(expected);
    }
  });
});
