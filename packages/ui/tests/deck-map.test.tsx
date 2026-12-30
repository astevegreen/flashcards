// @vitest-environment happy-dom
// The deck map: topics around their deck, the sheet a topic opens, and what its button sets up.
import {
  BUILTIN_NOTE_TYPE_IDS,
  compareCodeUnits,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type EventFactory,
  type FlashEvent,
  type ReviewRating,
} from '@flash/core';
import { act, useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DeckMapScreen from '../src/map/DeckMapScreen.tsx';
import { HANJA_KEY } from '@flash/core/stats';
import { MAP_GROUPING_KEY } from '../src/map/groupingChoice.ts';
import { useDeckMap } from '../src/map/useDeckMap.tsx';
import { StatsScreen } from '../src/screens/StatsScreen.tsx';
import {
  setStudyFilter,
  useStudyFilter,
  type ActiveStudyFilter,
} from '../src/study/filterStore.ts';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const DECK = 'map-deck';
const T0 = Date.UTC(2026, 10, 1);
const DAY = 86_400_000;
const BOTH_DIRECTIONS = ['layout:vocab-ja:recognition', 'layout:vocab-ja:production'];

let mounted: Mounted | undefined;
let running: ActiveStudyFilter | undefined;
afterEach(async () => {
  setStudyFilter(undefined);
  localStorage.removeItem(MAP_GROUPING_KEY);
  mounted = await teardownMounted(mounted);
});

function FilterProbe() {
  const filter = useStudyFilter();
  useEffect(() => {
    running = filter;
  }, [filter]);
  return null;
}

/** A deck with one note (one card) per tag list. */
function taggedDeck(
  tagLists: string[][],
  extra: (f: EventFactory) => FlashEvent[] = () => [],
): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'My words',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_JA,
        language: 'ja',
        created_at: T0,
      },
      T0,
    ),
    ...tagLists.map((tags, i) =>
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(DECK, `n${i}`),
          deck_id: DECK,
          source_key: `n${i}`,
          fields: { word: `語${i}`, meaning: `word ${i}` },
          tags,
          created_order: i,
        },
        T0 + i + 1,
      ),
    ),
    ...extra(f),
  ];
}

async function mountMap(events: FlashEvent[]) {
  const calls = { study: vi.fn(), cards: vi.fn(), back: vi.fn() };
  mounted = await mountWithApp(
    <>
      <DeckMapScreen
        deckId={DECK}
        onStudyDeck={calls.study}
        onViewCards={calls.cards}
        onBack={calls.back}
      />
      <FilterProbe />
    </>,
    { initialEvents: events },
  );
  await flush();
  return { m: mounted, calls };
}

function review(m: Mounted, note: number, rating: ReviewRating, at: number, layout = 0) {
  const { state, getEventFactory } = m.app();
  const cards = [...state.cards.values()].filter(
    (c) => c.note_id === deriveNoteId(DECK, `n${note}`),
  );
  const payload = {
    review_id: `r-${note}-${layout}-${at}`,
    card_id: must(cards[layout], 'card').id,
    rating,
    reviewed_at: at,
    tz_offset: 0,
    duration_ms: 1000,
    answer_mode: 'flip' as const,
    fsrs_params_version: 0,
    resulting_due_at: at,
  };
  return getEventFactory().create('ReviewRecorded', payload, at);
}

const heading = (m: Mounted) => m.container.querySelector('h1')?.textContent;
const text = (m: Mounted, id: string) => byTestId(m, id)?.textContent;
const bubbles = (m: Mounted) =>
  [...m.container.querySelectorAll('[data-testid^="map-topic-topic:"]')].map(
    (b) => b.querySelector('[data-map-label]')?.textContent,
  );

/** Waits for the lazy-loaded screen. */
const untilMapShows = (m: Mounted) =>
  vi.waitFor(
    async () => {
      await flush(1);
      must(byTestId(m, 'deck-map'));
    },
    { timeout: 10_000, interval: 20 },
  );

/** Android Back: Escape sent to the panel itself. */
async function pressBack(m: Mounted): Promise<void> {
  await act(async () => {
    must(byTestId(m, 'deck-map')).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
}

describe('Deck map', () => {
  it('studies a topic in two taps, with a filter over exactly its cards', async () => {
    const { m, calls } = await mountMap(taggedDeck([['Food'], ['Food::Fruit'], ['Travel'], []]));
    expect(heading(m)).toBe('My words topic map');
    expect(bubbles(m)).toEqual(['Food', 'Travel']);
    expect(byTestId(m, 'map-topic-topic:food')?.getAttribute('aria-label')).toContain(
      'Food. 0 of 2 mastered. 0 mastered, 0 studied, 0 needs work, 2 unstudied',
    );

    await click(byTestId(m, 'map-topic-topic:food'));
    expect(text(m, 'topic-count-unstudied')).toBe('2');
    expect(text(m, 'topic-readiness')).toBe('2 cards ready now.');
    await click(byTestId(m, 'topic-study'));
    expect(calls.study).toHaveBeenCalledWith(DECK);
    expect(running).toEqual({
      label: 'Food',
      filter: { deckIds: [DECK], categories: { mode: 'any', tags: ['food'] } },
      scope: { deckId: DECK },
    });
  });

  it('studies the whole deck without a filter, and the cards without a topic with one', async () => {
    const { m } = await mountMap(taggedDeck([['food'], [], []]));
    await click(byTestId(m, 'topic-row-no-topic'));
    expect(text(m, 'topic-readiness')).toBe('2 cards ready now.');
    await click(byTestId(m, 'topic-study'));
    expect(running?.filter.categories).toEqual({ mode: 'none', tags: ['food'] });

    await click(byTestId(m, 'map-topic-centre'));
    expect(text(m, 'topic-study')).toBe('Study this deck');
    await click(byTestId(m, 'topic-study'));
    expect(running).toBeUndefined();
  });

  it('goes into subtopics and back by the path, the Back button and Android Back', async () => {
    const { m, calls } = await mountMap(
      taggedDeck([['food::fruit::citrus'], ['food::meat'], ['travel']]),
    );
    const openFood = async () => {
      await click(byTestId(m, 'map-topic-topic:food'));
      await click(byTestId(m, 'topic-subtopics'));
    };
    await openFood();
    expect(heading(m)).toBe('food topic map');
    expect(document.activeElement?.tagName).toBe('H1');
    expect(byTestId(m, 'topic-sheet')).toBeNull();
    expect(bubbles(m)).toEqual(['fruit', 'meat']);

    await click(byTestId(m, 'map-topic-topic:food::fruit'));
    await click(byTestId(m, 'topic-subtopics'));
    expect(bubbles(m)).toEqual(['citrus']);
    await click(byTestId(m, 'map-path-1'));
    expect(heading(m)).toBe('food topic map');
    await click(byTestId(m, 'map-path-0'));
    expect(heading(m)).toBe('My words topic map');

    await openFood();
    await pressBack(m);
    expect(heading(m)).toBe('My words topic map');
    await openFood();
    await click(byTestId(m, 'map-back'));
    expect(calls.back).not.toHaveBeenCalled();
    await pressBack(m);
    expect(calls.back).toHaveBeenCalledTimes(1);
  });

  it('suggests the topic that needs work, says why, and marks overlooked ones', async () => {
    const now = Date.now();
    const { m } = await mountMap(taggedDeck([['weak'], ['weak'], ['old'], ['never']]));
    // "weak" was learned, then missed four times; "old" was answered once, 20 days ago.
    const lapses = [40, 30, 20, 10].flatMap((days) => [
      review(m, 0, 4, now - days * DAY),
      review(m, 0, 1, now - (days - 5) * DAY),
    ]);
    await act(async () => m.app().emitEvents([review(m, 2, 3, now - 20 * DAY), ...lapses]));
    await flush();
    expect(text(m, 'map-suggested')).toContain('Suggested next: 1 card needs work');
    expect(text(m, 'map-topic-topic:weak')).toContain('Suggested next');
    expect(text(m, 'map-topic-topic:never')).toContain('Overlooked');
    await click(byTestId(m, 'map-topic-topic:old'));
    expect(text(m, 'topic-sheet-note')).toBe('Overlooked: not studied for 20 days');
  });

  it('offers practice when nothing is scheduled', async () => {
    const noNew = (f: EventFactory) => [
      f.create(
        'DeckSettingsChanged',
        { deck_id: DECK, settings: { new_cards_per_day: 0 } },
        T0 + 500,
      ),
    ];
    const { m, calls } = await mountMap(taggedDeck([['food'], ['food']], noNew));
    await click(byTestId(m, 'map-topic-topic:food'));
    expect(byTestId(m, 'topic-study')).toBeNull();
    await click(byTestId(m, 'topic-practice'));
    expect(calls.study).toHaveBeenCalledWith(DECK);
    expect(running?.label).toBe('food · Practice');
    expect(running?.scope).toEqual({ deckId: DECK });
    const session = must(running?.session);
    const { state } = m.app();
    const clock = { deckId: undefined, nowMs: Date.now(), tzOffsetMinutes: 0 };
    expect(session.buildQueue(state, clock).queue).toHaveLength(2);
  });

  it('offers nothing once both directions of every word were answered today', async () => {
    const both = (f: EventFactory) => [
      f.create(
        'DeckSettingsChanged',
        {
          deck_id: DECK,
          settings: { enabled_layout_ids: BOTH_DIRECTIONS },
        },
        T0 + 500,
      ),
    ];
    const { m } = await mountMap(taggedDeck([['food']], both));
    const now = Date.now();
    await act(async () =>
      m.app().emitEvents([review(m, 0, 4, now - 2000), review(m, 0, 4, now - 1000, 1)]),
    );
    await flush();
    await click(byTestId(m, 'map-topic-topic:food'));
    expect(text(m, 'topic-readiness')).toBe("You've practised these today.");
    expect(byTestId(m, 'topic-study')).toBeNull();
    expect(byTestId(m, 'topic-practice')).toBeNull();
  });

  it('keeps the scheduled cards for a whole deck when Settings studies by practice', async () => {
    const { m } = await mountMap(taggedDeck([['food'], []]));
    await act(async () => m.app().updatePreferences({ study_method: 'practice' }));
    await click(byTestId(m, 'map-topic-centre'));
    await click(byTestId(m, 'topic-study'));
    // Study starts a practice round of its own only where no filter is set.
    expect(running).toEqual({
      label: 'My words',
      filter: { deckIds: [DECK] },
      scope: { deckId: DECK },
    });
  });

  it('closes the sheet and leaves the level of a topic that a sync takes away', async () => {
    const { m } = await mountMap(taggedDeck([['food::fruit'], ['travel']]));
    const retag = (tags: string[]) =>
      act(async () => {
        const at = Date.now();
        const payload = {
          note_id: deriveNoteId(DECK, 'n0'),
          deck_id: DECK,
          source_key: 'n0',
          fields: { word: '語0', meaning: 'word 0' },
          tags,
          created_order: 0,
        };
        m.app().emitEvents([m.app().getEventFactory().create('NoteUpserted', payload, at)]);
      });

    await click(byTestId(m, 'map-topic-topic:food'));
    await click(byTestId(m, 'topic-subtopics'));
    await click(byTestId(m, 'map-topic-centre:food'));
    expect(text(m, 'topic-study')).toBe('Study this topic');
    await retag(['travel']);
    // Not "Study this deck", which is what the centre now is.
    expect(byTestId(m, 'topic-sheet')).toBeNull();
    expect(heading(m)).toBe('My words topic map');
    expect(document.activeElement?.tagName).toBe('H1');

    await click(byTestId(m, 'map-topic-topic:travel'));
    await retag(['food::fruit']);
    expect(byTestId(m, 'topic-sheet')).not.toBeNull();
    // Food is back, but nobody asked to open it again.
    expect(heading(m)).toBe('My words topic map');
    await click(byTestId(m, 'topic-sheet-close'));

    await click(byTestId(m, 'map-topic-topic:food'));
    await retag(['travel']);
    expect(byTestId(m, 'topic-sheet')).toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
    await retag(['food::fruit']);
    expect(byTestId(m, 'topic-sheet')).toBeNull();
  });

  it('closes when its deck is archived, and stays closed when the deck returns', async () => {
    function Host() {
      const { openMap, mapScreen } = useDeckMap({ onStudyDeck: () => {}, onViewCards: undefined });
      return (
        <>
          <button type="button" data-testid="open" onClick={() => openMap(DECK, 'open')}>
            Open
          </button>
          {mapScreen}
        </>
      );
    }
    mounted = await mountWithApp(<Host />, { initialEvents: taggedDeck([['food']]) });
    const m = mounted;
    await click(byTestId(m, 'open'));
    await untilMapShows(m);
    await act(async () => m.app().updateDeckSettings(DECK, { archived: true }));
    expect(byTestId(m, 'deck-map')).toBeNull();
    await act(async () => m.app().updateDeckSettings(DECK, { archived: false }));
    await flush();
    expect(byTestId(m, 'deck-map')).toBeNull();
  });

  describe('Group by', () => {
    const MIXED = [
      ['topic::food', 'level::1'],
      ['topic::food', 'level::2'],
      ['topic::travel', 'level::1'],
      ['level::2'],
    ];
    const groupBy = (m: Mounted) => byTestId(m, 'map-group-by') as HTMLSelectElement | null;
    const choose = (m: Mounted, key: string) =>
      act(async () => {
        const select = must(groupBy(m));
        select.value = key;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });

    it('opens on the topics, and studies the cards outside them', async () => {
      const { m } = await mountMap(taggedDeck(MIXED));
      expect([...must(groupBy(m)).options].map((o) => o.text)).toEqual([
        'Level',
        'Topic',
        'All tags',
      ]);
      expect(groupBy(m)?.value).toBe('topic');
      expect(bubbles(m)).toEqual(['food', 'travel']);
      expect(heading(m)).toBe('My words topic map');

      await click(byTestId(m, 'topic-row-no-topic'));
      expect(text(m, 'topic-sheet')).toContain('Other cards');
      expect(text(m, 'topic-readiness')).toBe('1 card ready now.');
      await click(byTestId(m, 'topic-study'));
      expect(running?.filter.categories).toEqual({
        mode: 'none',
        tags: ['topic::food', 'topic::travel'],
      });
    });

    it('changes the map and remembers the choice for this deck', async () => {
      const first = await mountMap(taggedDeck(MIXED));
      await choose(first.m, 'level');
      expect(bubbles(first.m)).toEqual(['level 1', 'level 2']);
      await choose(first.m, '');
      expect(bubbles(first.m)).toEqual(['level', 'topic']);
      await teardownMounted(first.m);

      const { m } = await mountMap(taggedDeck(MIXED));
      expect(groupBy(m)?.value).toBe('');
      expect(JSON.parse(localStorage.getItem(MAP_GROUPING_KEY) ?? '')).toEqual({ [DECK]: '' });
    });

    it('is offered on the deck only, not inside a topic', async () => {
      const { m } = await mountMap(taggedDeck(MIXED));
      await choose(m, '');
      await click(byTestId(m, 'map-topic-topic:topic'));
      await click(byTestId(m, 'topic-subtopics'));
      expect(groupBy(m)).toBeNull();
      await click(byTestId(m, 'map-back'));
      expect(groupBy(m)?.value).toBe('');
    });

    it.each(['gone', '{"map-deck":"gone"}', '[]', '{"map-deck":7}'])(
      'picks a grouping itself when the stored choice is %s',
      async (stored) => {
        localStorage.setItem(MAP_GROUPING_KEY, stored);
        const { m } = await mountMap(taggedDeck(MIXED));
        expect(groupBy(m)?.value).toBe('topic');
      },
    );

    it('names a grouping inside another tag by its whole path', async () => {
      const { m } = await mountMap(
        taggedDeck([
          ['core::step::a', 'core::theme::food'],
          ['core::step::b', 'core::theme::travel'],
        ]),
      );
      expect([...must(groupBy(m)).options].map((o) => o.text)).toEqual([
        'Core',
        'Core › Step',
        'Core › Theme',
        'All tags',
      ]);
    });

    it('keeps its pick while open, though a synced card would change it', async () => {
      const lessons = [...Array.from({ length: 9 }, (_, n) => [`lesson::${n % 2}::p${n}`]), ['x']];
      const { m } = await mountMap(taggedDeck(lessons));
      expect(groupBy(m)?.value).toBe('lesson');
      await click(byTestId(m, 'map-topic-topic:lesson::1'));
      await click(byTestId(m, 'topic-subtopics'));
      const inside = bubbles(m);

      await act(async () => {
        const untagged = m
          .app()
          .getEventFactory()
          .create('NoteUpserted', {
            note_id: deriveNoteId(DECK, 'late'),
            deck_id: DECK,
            source_key: 'late',
            fields: { word: '新', meaning: 'late' },
            tags: [],
            created_order: 99,
          });
        await m.app().emitEvents([untagged]);
      });
      expect(bubbles(m)).toEqual(inside);
      await click(byTestId(m, 'map-back'));
      expect(groupBy(m)?.value).toBe('lesson');
      expect(localStorage.getItem(MAP_GROUPING_KEY)).toBeNull();
    });

    it('picks again when the grouping goes away while open', async () => {
      const { m } = await mountMap(taggedDeck([['topic::food'], ['topic::travel'], ['x']]));
      expect(groupBy(m)?.value).toBe('topic');
      await act(async () => {
        const retag = m
          .app()
          .getEventFactory()
          .create('NoteUpserted', {
            note_id: deriveNoteId(DECK, 'n1'),
            deck_id: DECK,
            source_key: 'n1',
            fields: {},
            tags: ['topic::food'],
          });
        await m.app().emitEvents([retag]);
      });
      expect(groupBy(m)).toBeNull();
      expect(bubbles(m)).toEqual(['topic', 'x']);
    });

    it('stays away from a deck with one way to group it', async () => {
      const { m } = await mountMap(taggedDeck([['food'], ['travel']]));
      expect(groupBy(m)).toBeNull();
    });
  });

  describe('a deck without tags', () => {
    const untagged = (n: number) => taggedDeck(Array.from({ length: n }, () => []));

    it('is shown in sections, and one is studied in two taps', async () => {
      const { m, calls } = await mountMap(untagged(60));
      expect(byTestId(m, 'map-group-by')).toBeNull();
      expect(byTestId(m, 'map-no-topics')).toBeNull();
      expect(bubbles(m)).toEqual(['Words 1–25', 'Words 26–50', 'Words 51–60']);

      await click(byTestId(m, 'map-topic-topic: deck-order::25::51'));
      expect(text(m, 'topic-readiness')).toBe('10 cards ready now.');
      expect(text(m, 'topic-study')).toBe('Study this section');
      await click(byTestId(m, 'topic-study'));
      expect(calls.study).toHaveBeenCalledWith(DECK);
      expect(running?.label).toBe('Words 51–60');
      expect(running?.filter.categories).toBeUndefined();
      expect([...(running?.filter.noteIds ?? [])].sort(compareCodeUnits)).toEqual(
        Array.from({ length: 10 }, (_, i) => deriveNoteId(DECK, `n${50 + i}`)).sort(
          compareCodeUnits,
        ),
      );
    });

    it('opens a large section into smaller ones', async () => {
      const { m } = await mountMap(untagged(320));
      expect(bubbles(m)).toEqual([
        'Words 1–100',
        'Words 101–200',
        'Words 201–300',
        'Words 301–320',
      ]);
      await click(byTestId(m, 'map-topic-topic: deck-order::100::101'));
      expect(text(m, 'topic-subtopics')).toBe('See 4 smaller sections');
      await click(byTestId(m, 'topic-subtopics'));
      expect(bubbles(m)[0]).toBe('Words 101–125');
    });

    it('can be chosen for a deck with tags', async () => {
      const { m } = await mountMap(
        taggedDeck(Array.from({ length: 30 }, (_, n) => [n % 2 ? 'food' : 'travel'])),
      );
      const select = must(byTestId(m, 'map-group-by')) as HTMLSelectElement;
      expect([...select.options].map((o) => o.text)).toEqual(['All tags', 'Deck order']);
      expect(bubbles(m)).toEqual(['food', 'travel']);
      await act(async () => {
        select.value = ' deck-order';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(bubbles(m)).toEqual(['Words 1–25', 'Words 26–30']);
    });
  });

  it('groups a Korean deck by shared Hanja, lists the words and studies them', async () => {
    const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
    const words = [
      ['학교', '學校', 'school'],
      ['바다', '', 'sea'],
      ['학생', '學生', 'student'],
      ['대학', '大學', '{b:university}'],
    ];
    const { m, calls } = await mountMap([
      f.create(
        'DeckCreated',
        {
          deck_id: DECK,
          name: 'Korean',
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: T0,
        },
        T0,
      ),
      ...words.map(([word = '', hanja = '', meaning = ''], i) =>
        f.create(
          'NoteUpserted',
          {
            note_id: deriveNoteId(DECK, `n${i}`),
            deck_id: DECK,
            source_key: `n${i}`,
            fields: { word, hanja, meaning },
            tags: ['words'],
            created_order: i,
          },
          T0 + i + 1,
        ),
      ),
    ]);
    const groupBy = must(byTestId(m, 'map-group-by')) as HTMLSelectElement;
    expect([...groupBy.options].map((o) => o.text)).toEqual(['All tags', 'Shared Hanja']);
    await act(async () => {
      groupBy.value = HANJA_KEY;
      groupBy.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(byTestId(m, `map-topic-topic:${HANJA_KEY}::學`));
    const list = must(byTestId(m, 'topic-words'));
    expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      '학교school',
      '학생student',
      '대학university',
    ]);
    expect(text(m, 'topic-study')).toBe('Study these words');
    await click(byTestId(m, 'topic-study'));
    expect(calls.study).toHaveBeenCalledWith(DECK);
    expect(running?.label).toBe('學 학');
    expect(running?.filter.noteIds).toEqual([0, 2, 3].map((i) => deriveNoteId(DECK, `n${i}`)));
  });

  it('shows the same topics as a list', async () => {
    const { m } = await mountMap(taggedDeck([['food'], ['travel'], []]));
    await click(byTestId(m, 'map-view-list'));
    expect(byTestId(m, 'topic-map')).toBeNull();
    const rows = [...m.container.querySelectorAll('[data-testid^="topic-row-"]')];
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'topic-row-centre',
      'topic-row-topic:food',
      'topic-row-topic:travel',
      'topic-row-no-topic',
    ]);
    await click(byTestId(m, 'topic-row-topic:travel'));
    expect(byTestId(m, 'topic-study')).not.toBeNull();
  });

  it('asks for tags on a deck without any, with a link to its cards', async () => {
    const { m, calls } = await mountMap(taggedDeck([[], ['leech']]));
    expect(text(m, 'map-no-topics')).toContain('Add tags to see topics here.');
    expect(byTestId(m, 'map-view-list')).toBeNull();
    await click(byTestId(m, 'map-view-cards'));
    expect(calls.cards).toHaveBeenCalledWith(DECK);
  });

  it('has nothing to study in a deck without cards', async () => {
    const { m } = await mountMap(taggedDeck([]));
    expect(text(m, 'map-no-topics')).toContain('no cards to study yet');
    await click(byTestId(m, 'map-topic-centre'));
    expect(byTestId(m, 'topic-study')).toBeNull();
    expect(byTestId(m, 'topic-practice')).toBeNull();
    expect(text(m, 'topic-readiness')).toBe('No cards to study yet.');
  });

  it('opens from Statistics once one deck is chosen, and gives focus back', async () => {
    mounted = await mountWithApp(<StatsScreen onStudyDeck={() => {}} />, {
      initialEvents: taggedDeck([['food']]),
    });
    const m = mounted;
    expect(byTestId(m, 'stats-deck-map')).toBeNull();
    const picker = must(m.container.querySelector<HTMLSelectElement>('select'));
    await act(async () => {
      picker.value = DECK;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click(byTestId(m, 'stats-deck-map'));
    await untilMapShows(m);
    await click(byTestId(m, 'map-back'));
    expect(document.activeElement?.id).toBe('stats-deck-map');
  });
});
