import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createEventFactory, replayAllEvents, type CollectionState } from '../src/events/replay.ts';
import type { KnownEvent } from '../src/events/types.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { CardScheduleState } from '../src/model/types.ts';
import {
  classifyTopicCard,
  computeDeckTopicProgress,
  deckGroupings,
  defaultGrouping,
  MATURE_INTERVAL_DAYS,
  NEEDS_WORK_LAPSES,
  noTopicFilter,
  topicFilter,
  type TopicCounts,
  type TopicNode,
} from '../src/stats/index.ts';
import { filterCardIds } from '../src/study/filter.ts';

const T0 = Date.UTC(2026, 0, 5, 3, 0, 0);
const DECK = 'deck-topics';
const REC = 'layout:vocab-ko:recognition';
const PROD = 'layout:vocab-ko:production';

const noteId = (n: number, deck = DECK) => deriveNoteId(deck, `n${n}`);
const cardId = (n: number, layout = REC, deck = DECK) => deriveCardId(noteId(n, deck), layout, 0);

/** A Korean deck with one note per tag list, plus whatever `extra` appends. */
function collection(
  tagLists: readonly string[][],
  extra: (f: ReturnType<typeof createEventFactory>) => KnownEvent[] = () => [],
  deck = DECK,
): CollectionState {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const events: KnownEvent[] = [
    f.create(
      'DeckCreated',
      {
        deck_id: deck,
        name: 'Topics',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0,
    ),
    ...tagLists.map((tags, n) =>
      f.create(
        'NoteUpserted',
        {
          note_id: noteId(n, deck),
          deck_id: deck,
          source_key: `n${n}`,
          fields: { word: `w${n}`, meaning: `m${n}` },
          tags,
        },
        T0,
      ),
    ),
  ];
  events.push(...extra(f));
  return replayAllEvents(events);
}

function bothDirections(f: ReturnType<typeof createEventFactory>): KnownEvent {
  return f.create(
    'DeckSettingsChanged',
    { deck_id: DECK, settings: { enabled_layout_ids: [PROD, REC] } },
    T0 + 1000,
  );
}

function setSchedule(state: CollectionState, id: string, patch: Partial<CardScheduleState>): void {
  const card = state.cards.get(id);
  if (!card) throw new Error(`missing card ${id}`);
  state.cards.set(id, { ...card, schedule: { ...card.schedule, ...patch } });
}

const MASTERED = { state: 2, scheduled_days: MATURE_INTERVAL_DAYS } as const;

function counts(patch: Partial<TopicCounts> = {}): TopicCounts {
  const base = { unstudied: 0, studied: 0, mastered: 0, needsWork: 0, ...patch };
  return { ...base, total: base.unstudied + base.studied + base.mastered + base.needsWork };
}

/** The tree as `key: total` lines, indented by level. */
function outline(nodes: readonly TopicNode[], depth = 0): string[] {
  return nodes.flatMap((n) => [
    `${'  '.repeat(depth)}${n.key}: ${n.counts.total}`,
    ...outline(n.children, depth + 1),
  ]);
}

function flatten(nodes: readonly TopicNode[]): TopicNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

describe('classifyTopicCard', () => {
  const base: CardScheduleState = {
    due: 0,
    stability: 1,
    difficulty: 5,
    scheduled_days: 0,
    learning_steps: 0,
    reps: 0,
    lapses: 0,
    state: 0,
  };
  const below = MATURE_INTERVAL_DAYS - 1;
  const many = NEEDS_WORK_LAPSES;

  it.each([
    ['new', { state: 0 }, 'unstudied'],
    ['learning', { state: 1 }, 'studied'],
    ['in review below 21 days', { state: 2, scheduled_days: below }, 'studied'],
    ['in review at 21 days', { state: 2, scheduled_days: 21 }, 'mastered'],
    ['relearning after one lapse', { state: 3, lapses: 1 }, 'needsWork'],
    ['two lapses', { state: 2, scheduled_days: 5, lapses: many - 1 }, 'studied'],
    ['three lapses', { state: 2, scheduled_days: 5, lapses: many }, 'needsWork'],
    ['three lapses, learned well since', { ...MASTERED, lapses: many }, 'mastered'],
    ['relearning after a long interval', { state: 3, scheduled_days: 30, lapses: 1 }, 'needsWork'],
  ] as const)('%s', (_name, patch, expected) => {
    expect(classifyTopicCard({ ...base, ...patch })).toBe(expected);
  });
});

describe('computeDeckTopicProgress', () => {
  it('counts a card in each of its topics, and once in the deck', () => {
    const state = collection([['food', 'travel'], ['food']]);
    setSchedule(state, cardId(0), MASTERED);
    const progress = computeDeckTopicProgress(state, DECK);
    expect(progress.counts).toEqual(counts({ mastered: 1, unstudied: 1 }));
    expect(progress.topics.map((t) => [t.key, t.counts])).toEqual([
      ['food', counts({ mastered: 1, unstudied: 1 })],
      ['travel', counts({ mastered: 1 })],
    ]);
    expect(progress.noTopic).toEqual(counts());
  });

  it('counts a card once in a parent, even when it is in two of its children', () => {
    const state = collection([
      ['food::fruit', 'food::red'],
      ['food', 'food::fruit'],
      ['food::fruit::citrus'],
    ]);
    expect(outline(computeDeckTopicProgress(state, DECK).topics)).toEqual([
      'food: 3',
      '  food::fruit: 3',
      '    food::fruit::citrus: 1',
      '  food::red: 1',
    ]);
  });

  it('puts cards without a topic under noTopic; the leech tag is not a topic', () => {
    const state = collection([[], ['leech'], [' Leech ', 'food'], ['leech::x']]);
    const progress = computeDeckTopicProgress(state, DECK);
    expect(progress.noTopic).toEqual(counts({ unstudied: 2 }));
    expect(outline(progress.topics)).toEqual(['food: 1', 'leech::x: 1']);
  });

  it('counts both directions of a word separately, and drops one that is switched off', () => {
    const both = collection([['food']], (f) => [bothDirections(f)]);
    setSchedule(both, cardId(0, REC), MASTERED);
    expect(computeDeckTopicProgress(both, DECK).topics[0]?.counts).toEqual(
      counts({ mastered: 1, unstudied: 1 }),
    );

    const off = collection([['food']], (f) => [
      bothDirections(f),
      f.create(
        'DeckSettingsChanged',
        { deck_id: DECK, settings: { enabled_layout_ids: [REC] } },
        T0 + 2000,
      ),
    ]);
    expect(computeDeckTopicProgress(off, DECK).topics[0]?.counts.total).toBe(1);
  });

  it('leaves out suspended cards, empty cards and archived notes', () => {
    const state = collection([['food'], ['food'], ['food', 'gone'], ['food']], (f) => [
      f.create('CardSuspended', { card_id: cardId(0) }, T0 + 1000),
      f.create('NoteArchived', { note_id: noteId(2) }, T0 + 1000),
    ]);
    const empty = state.cards.get(cardId(1));
    if (!empty) throw new Error('missing card');
    state.cards.set(empty.id, { ...empty, empty: true });
    const progress = computeDeckTopicProgress(state, DECK);
    expect(progress.counts.total).toBe(1);
    expect(outline(progress.topics)).toEqual(['food: 1']);
  });

  it('covers only the deck asked for, and is empty for an unknown one', () => {
    const state = collection([['food']]);
    const nothing = { counts: counts(), topics: [], noTopic: counts(), sections: [], hanja: [] };
    expect(computeDeckTopicProgress(state, 'deck-other')).toEqual(nothing);
    expect(computeDeckTopicProgress(state, DECK).counts.total).toBe(1);
  });

  it('merges spellings and labels a topic with the most used one', () => {
    const nfd = '음식'.normalize('NFD');
    const state = collection([['Food::Fruit'], ['food::fruit'], ['FOOD::Fruit'], [nfd], ['음식']]);
    const { topics } = computeDeckTopicProgress(state, DECK);
    expect(outline(topics)).toEqual(['food: 3', '  food::fruit: 3', '음식: 2']);
    // food, Food and FOOD tie at one note each: code-unit order picks FOOD.
    expect(flatten(topics).map((t) => t.label)).toEqual(['FOOD', 'Fruit', '음식']);
  });

  it('names a topic without letters after its parent', () => {
    const state = collection([['Lesson::1::A'], ['Lesson::2'], ['Lesson::3과'], ['4']]);
    const { topics } = computeDeckTopicProgress(state, DECK);
    expect(flatten(topics).map((t) => t.label)).toEqual([
      '4',
      'Lesson',
      'Lesson 1',
      'A',
      'Lesson 2',
      '3과',
    ]);
  });

  it('skips blank levels from imported tags', () => {
    const state = collection([['food::'], ['::fruit'], ['a::::b'], ['::'], ['  ']]);
    const progress = computeDeckTopicProgress(state, DECK);
    expect(outline(progress.topics)).toEqual(['::fruit: 1', 'a: 1', '  a::::b: 1', 'food: 1']);
    expect(progress.noTopic.total).toBe(2);
  });

  it('moves a subtopic up when the filter could not select its parent', () => {
    const state = collection([['Food :: Fruit'], ['food::fruit'], ['a::b ::c']]);
    const { topics } = computeDeckTopicProgress(state, DECK);
    expect(outline(topics)).toEqual([
      'a: 1',
      '  a::b ::c: 1',
      'food: 1',
      '  food::fruit: 1',
      'food :: fruit: 1',
    ]);
  });

  it('knows when a topic was last answered, by a review or by practice', () => {
    const state = collection([['food::fruit'], ['food'], ['travel'], ['new']], (f) => [
      f.create(
        'PracticeRecorded',
        {
          practice_id: 'p1',
          session_id: 's1',
          card_id: cardId(2),
          rating: 3,
          practiced_at: T0 + 7000,
          tz_offset: 0,
          duration_ms: 0,
          answer_mode: 'flip',
        },
        T0 + 7000,
      ),
    ]);
    for (const [n, at] of [
      [0, T0 + 9000],
      [1, T0 + 5000],
      [2, T0 + 3000],
    ] as const) {
      const card = state.cards.get(cardId(n));
      if (!card) throw new Error('missing card');
      state.cards.set(card.id, { ...card, last_reviewed_at: at });
    }
    const nodes = flatten(computeDeckTopicProgress(state, DECK).topics);
    expect(nodes.map((n) => [n.key, n.lastAnsweredAt])).toEqual([
      ['food', T0 + 9000],
      ['food::fruit', T0 + 9000],
      ['new', undefined],
      ['travel', T0 + 7000],
    ]);
  });

  it('leaves out an archived deck', () => {
    const state = collection([['food']]);
    const deck = state.decks.get(DECK);
    if (!deck) throw new Error('missing deck');
    state.decks.set(DECK, { ...deck, archived: true });
    expect(computeDeckTopicProgress(state, DECK).counts.total).toBe(0);
  });

  it('property: states add up, and a topic counts the cards its category filter selects', async () => {
    const tag = fc
      .array(fc.constantFrom('a', 'B', 'b', '나', 'a ', ' b', '', 'ΑΣ', 'leech'), {
        minLength: 1,
        maxLength: 3,
      })
      .map((parts) => parts.join('::'));
    const note = fc.record({
      tags: fc.array(tag, { maxLength: 4 }),
      state: fc.constantFrom(0 as const, 1 as const, 2 as const, 3 as const),
      days: fc.integer({ min: 0, max: 40 }),
      lapses: fc.integer({ min: 0, max: 5 }),
    });
    await fc.assert(
      fc.property(fc.array(note, { maxLength: 8 }), (notes) => {
        const state = collection(notes.map((n) => n.tags));
        for (const [i, n] of notes.entries()) {
          setSchedule(state, cardId(i), {
            state: n.state,
            scheduled_days: n.days,
            lapses: n.lapses,
          });
        }
        const progress = computeDeckTopicProgress(state, DECK);
        expect(progress.counts.total).toBe(notes.length);
        const nodes = flatten(progress.topics);
        for (const c of [progress.counts, progress.noTopic, ...nodes.map((n) => n.counts)]) {
          expect(c.unstudied + c.studied + c.mastered + c.needsWork).toBe(c.total);
        }
        const inATopic = new Set<string>();
        for (const node of nodes) {
          const selected = filterCardIds(state, topicFilter(DECK, node), {
            nowMs: T0,
            tzOffsetMinutes: 0,
          });
          expect(node.counts.total, node.key).toBe(selected.size);
          for (const id of selected) inATopic.add(id);
        }
        expect(progress.noTopic.total).toBe(notes.length - inATopic.size);
        if (nodes.length === 0) return;
        const untagged = filterCardIds(state, noTopicFilter(DECK, progress.topics), {
          nowMs: T0,
          tzOffsetMinutes: 0,
        });
        expect([...untagged].filter((id) => inATopic.has(id))).toEqual([]);
        expect(untagged.size).toBe(progress.noTopic.total);
        // Whatever the map is grouped by, its topics and its other cards are the whole deck.
        for (const { key, topics, rest } of deckGroupings(progress)) {
          const inTopics = new Set(
            topics.flatMap((t) => [
              ...filterCardIds(state, topicFilter(DECK, t), { nowMs: T0, tzOffsetMinutes: 0 }),
            ]),
          );
          const others = filterCardIds(state, noTopicFilter(DECK, topics), {
            nowMs: T0,
            tzOffsetMinutes: 0,
          });
          expect(rest.total, key).toBe(others.size);
          expect(rest.unstudied + rest.studied + rest.mastered + rest.needsWork).toBe(rest.total);
          expect(inTopics.size + others.size, key).toBe(notes.length);
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe('deckGroupings', () => {
  const groupings = (tagLists: readonly string[][]) => {
    const progress = computeDeckTopicProgress(collection(tagLists), DECK);
    const all = deckGroupings(progress);
    return { all, keys: all.map((g) => g.key), opensOn: defaultGrouping(progress, all)?.key };
  };

  it('offers each parent tag that covers half the cards, and opens on the one named topic', () => {
    const { all, keys, opensOn } = groupings([
      ['Topic::Food', 'level::1', 'pos::noun'],
      ['Topic::Travel', 'level::2', 'pos::verb'],
      ['level::2', 'pos::noun'],
      ['Topic', 'level::1', 'pos::noun'],
    ]);
    expect(keys).toEqual(['level', 'pos', 'topic', undefined]);
    expect(opensOn).toBe('topic');
    const topic = all.find((g) => g.key === 'topic');
    expect(topic?.names).toEqual(['Topic']);
    expect(topic?.topics.map((t) => t.label)).toEqual(['Food', 'Travel']);
    // The note with no topic, and the one tagged only with the parent.
    expect(topic?.rest).toEqual(counts({ unstudied: 2 }));
  });

  it.each(['주제', '카테고리', 'カテゴリー', 'テーマ', '主题', '類別', 'Themes'])(
    'opens on tags under %s',
    (name) => {
      const tagged = [[`${name}::a`], [`${name}::b`], ['x::1'], ['x::2']];
      expect(groupings(tagged).opensOn).toBe(name.toLowerCase());
    },
  );

  it('knows a topic name inside another tag', () => {
    const nested = groupings([
      ['core::theme::food', 'core::step::1'],
      ['core::theme::travel', 'core::step::2'],
    ]);
    expect(nested.keys).toEqual(['core', 'core::step', 'core::theme', undefined]);
    expect(nested.opensOn).toBe('core::theme');
    expect(nested.all[2]?.names).toEqual(['core', 'theme']);
  });

  it('opens on an unnamed parent only when it covers nearly every card', () => {
    const lessons = (n: number) => Array.from({ length: n }, (_, i) => [`lesson::${i % 3}`]);
    expect(groupings([...lessons(9), ['idiom']]).opensOn).toBe('lesson');
    const most = groupings([...lessons(8), ['idiom'], ['idiom']]);
    expect(most.keys).toEqual(['lesson', undefined]);
    expect(most.opensOn).toBeUndefined();
  });

  it('prefers the parent with more topics when several cover every card', () => {
    const notes = Array.from({ length: 6 }, (_, i) => [`a::${i % 2}`, `b::${i % 3}`]);
    expect(groupings(notes).opensOn).toBe('b');
  });

  it('offers only all tags for flat tags, one subtopic, small parents and no tags', () => {
    expect(groupings([['food'], ['travel']]).keys).toEqual([undefined]);
    expect(groupings([['topic::food'], ['topic::food']]).keys).toEqual([undefined]);
    expect(groupings([['topic::food'], ['topic::travel'], [], [], []]).keys).toEqual([undefined]);
    expect(groupings([[], []]).keys).toEqual([undefined]);
    expect(groupings([]).keys).toEqual([undefined]);
  });
});
