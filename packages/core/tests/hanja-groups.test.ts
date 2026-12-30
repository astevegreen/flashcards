// The deck map grouped by the Hanja a Korean deck's words share.
import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  createEventFactory,
  replayAllEvents,
  type CollectionState,
} from '../src/events/replay.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS, BUILTIN_NOTE_TYPES } from '../src/model/presets.ts';
import {
  computeDeckTopicProgress,
  deckGroupings,
  defaultGrouping,
  HANJA_KEY,
  overlookedTopics,
  splitMapTopics,
  suggestTopic,
  topicFilter,
  wordAndMeaning,
} from '../src/stats/index.ts';
import { filterCards } from '../src/study/filter.ts';

const T0 = Date.UTC(2026, 11, 30);
const DECK = 'ko-deck';
const CTX = { nowMs: T0, tzOffsetMinutes: 0 };

type Word = [word: string, hanja?: string, tags?: string[]];

function deckOf(words: readonly Word[], language = 'ko'): CollectionState {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const deck = f.create(
    'DeckCreated',
    {
      deck_id: DECK,
      name: 'Words',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language,
      created_at: T0,
    },
    T0,
  );
  const notes = words.map(([word, hanja = '', tags = []], i) =>
    f.create(
      'NoteUpserted',
      {
        note_id: deriveNoteId(DECK, word),
        deck_id: DECK,
        source_key: word,
        fields: { word, hanja, meaning: `meaning ${i}` },
        tags,
        created_order: i,
      },
      T0 + i + 1,
    ),
  );
  return replayAllEvents([deck, ...notes]);
}

const SCHOOL: Word[] = [
  ['학교', '學校'],
  ['바다'],
  ['학생', '學生'],
  ['대학', '大學'],
  ['생일', '生日'],
];
const hanjaOf = (state: CollectionState) => computeDeckTopicProgress(state, DECK).hanja;
const labels = (state: CollectionState) => hanjaOf(state).map((node) => node.label);
const idsOf = (words: string[]) => words.map((w) => deriveNoteId(DECK, w));

describe('shared Hanja', () => {
  it('groups the words that share a character, in deck order, with its reading', () => {
    const nodes = hanjaOf(deckOf(SCHOOL));
    expect(nodes.map((n) => [n.key, n.label])).toEqual([[`${HANJA_KEY}::學`, '學 학']]);
    expect(nodes[0]?.noteIds).toEqual(idsOf(['학교', '학생', '대학']));
  });

  it('needs three words, so two that share a character are no group', () => {
    expect(labels(deckOf(SCHOOL.slice(0, 3)))).toEqual([]);
  });

  it('reads the characters with their meanings, or beside the word, as people write them', () => {
    const state = deckOf([['학교', '學 배울 학 · 校 학교 교'], ['학생 (學生)'], ['學年[학년]']]);
    expect(labels(state)).toEqual(['學 학']);
  });

  it('counts a word once for a character it has twice', () => {
    const state = deckOf([
      ['가가', '家家'],
      ['가족', '家族'],
      ['화가', '畫家'],
    ]);
    expect(hanjaOf(state)[0]?.noteIds).toHaveLength(3);
  });

  it('takes the most common reading, and none that the word does not show', () => {
    // 女 is 여 at the start of a word and 녀 inside one.
    expect(
      labels(
        deckOf([
          ['여자', '女子'],
          ['여성', '女性'],
          ['소녀', '少女'],
        ]),
      ),
    ).toEqual(['女 여']);
    const longer: Word[] = [
      ['공부하다', '工夫'],
      ['공장장님', '工場'],
      ['공사하다', '工事'],
    ];
    expect(labels(deckOf(longer))).toEqual(['工']);
  });

  it('leaves out words without a card to study', () => {
    const state = deckOf(SCHOOL);
    const note = state.notes.get(deriveNoteId(DECK, '대학'));
    if (!note) throw new Error('no note');
    note.archived = true;
    expect(labels(state)).toEqual([]);
  });

  it('leaves out a word whose cards are all suspended', () => {
    const state = deckOf([...SCHOOL, ['학년', '學年']]);
    const suspend = (word: string) => {
      const f = createEventFactory('dev-b', 0, createHlcState('dev-b', T0 + 1000));
      const cards = [...state.cards.values()].filter((c) => c.note_id === deriveNoteId(DECK, word));
      applyEvents(
        state,
        cards.map((c) => f.create('CardSuspended', { card_id: c.id, reason: 'manual' }, T0 + 1000)),
      );
    };
    suspend('대학');
    expect(hanjaOf(state)[0]?.noteIds).toEqual(idsOf(['학교', '학생', '학년']));
    suspend('학년');
    expect(hanjaOf(state)).toEqual([]);
  });

  it('reads a word written in Hanja off its Hanja field', () => {
    const state = deckOf([
      ['學校', '학교'],
      ['學生', '학생'],
      ['大學', '대학'],
    ]);
    expect(labels(state)).toEqual(['學 학']);
  });

  it('lists a word and its meaning without markup, whatever the fields are called', () => {
    const vocab = BUILTIN_NOTE_TYPES.find((t) => t.id === BUILTIN_NOTE_TYPE_IDS.VOCAB_KO);
    const [note] = deckOf([['學年[학년]', '']]).notes.values();
    if (!vocab || !note) throw new Error('no note');
    note.fields = { word: '學年[학년]', hanja: '學年', meaning: '{b:school} year' };
    expect(wordAndMeaning(note, vocab)).toEqual({ word: '학년', meaning: 'school year' });

    const text = (key: string) => ({ key, label: key, kind: 'text' as const, lang: 'ko' });
    const anki = { ...vocab, fields: ['constructor', 'hanja', 'english'].map(text) };
    note.fields = { hanja: '學年', english: 'school year' };
    expect(wordAndMeaning(note, anki)).toEqual({ word: '', meaning: 'school year' });
    expect(wordAndMeaning(note, undefined)).toEqual({ word: '', meaning: '' });
  });

  it('is for Korean decks', () => {
    expect(labels(deckOf(SCHOOL, 'ja'))).toEqual([]);
    expect(labels(deckOf(SCHOOL, 'ko-KR'))).toEqual(['學 학']);
  });

  it('studies exactly the words it counts', () => {
    const state = deckOf(SCHOOL);
    const [node] = hanjaOf(state);
    if (!node) throw new Error('no group');
    const cards = filterCards(state, topicFilter(DECK, node), CTX);
    expect(cards).toHaveLength(node.counts.total);
    expect(new Set(cards.map((c) => c.note_id))).toEqual(new Set(node.noteIds));
  });

  it('is offered last, and no map opens on it by itself', () => {
    const offered = (state: CollectionState) => {
      const progress = computeDeckTopicProgress(state, DECK);
      const all = deckGroupings(progress);
      return { keys: all.map((g) => g.key), opensOn: defaultGrouping(progress, all)?.key };
    };
    expect(offered(deckOf(SCHOOL))).toEqual({ keys: [undefined, HANJA_KEY], opensOn: undefined });
    const tagged = SCHOOL.map(([w, h], i): Word => [w, h ?? '', [`topic::${i % 2}`]]);
    expect(offered(deckOf(tagged))).toEqual({
      keys: ['topic', undefined, HANJA_KEY],
      opensOn: 'topic',
    });
  });

  it('marks no character overlooked, shows the largest, and suggests the largest new one', () => {
    // 20 characters, each in its own three words; the first in a fourth too.
    const chars = [...'學校生日大中小人山水火木金土月年時分東西'];
    const words = chars.flatMap((c, i) => [0, 1, 2].map((n): Word => [`단${i}어${n}`, c]));
    const state = deckOf([...words, ['하나', '學']]);
    const nodes = hanjaOf(state).map((n, i) =>
      i === 0 ? { ...n, lastAnsweredAt: T0 - 60 * 86_400_000 } : n,
    );
    expect(overlookedTopics(nodes, T0).size).toBe(0);
    expect(suggestTopic(nodes)?.key).toBe(`${HANJA_KEY}::學`);
    const { shown, more } = splitMapTopics(nodes, new Set());
    expect([shown.length, more.length]).toEqual([12, 8]);
    expect(shown[0]?.label).toBe('學');
  });
});
