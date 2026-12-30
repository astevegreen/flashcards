import { describe, expect, it } from 'vitest';
import {
  applyEvents,
  compareCodeUnits,
  createEmptyState,
  createEventFactory,
  createHlcState,
  type CollectionState,
  type EventFactory,
  type KnownEvent,
} from '../src/index.ts';
import { computeStatePatch, mergeStatePatch } from '../src/events/patch.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import { deriveNoteId } from '../src/ids.ts';
import LEGACY_TAGS from '../src/starters/generated/legacy-tags.ts';
import {
  buildStarterDeckEvents,
  findStarterDeck,
  loadStarterDeck,
  STARTER_SEED_EPOCH_MS,
  starterDeckId,
} from '../src/starters/index.ts';
import {
  buildStarterDeckUpgradeEvents,
  loadStarterLegacyGlosses,
  planStarterDeckUpgrade,
  starterDecksDueForUpgrade,
} from '../src/starters/upgrade.ts';
import { defaultGrouping, deckGroupings } from '../src/stats/topic-groupings.ts';
import { computeDeckTopicProgress } from '../src/stats/topics.ts';
import { listStudySets } from '../src/study/custom-study.ts';
import type { CardFilter } from '../src/study/filter.ts';
import { filterNoteIds } from '../src/study/filter-lists.ts';

/** The Korean starter deck's tags, and how a deck seeded before 1.5.0 gets them. */

const SLUG = 'starter-ko-core';
const DECK_ID = starterDeckId(SLUG);
const KEY = 'nikl:물01:noun';
const NOTE_ID = deriveNoteId(DECK_ID, KEY);
const OLD = ['nikl-a', 'noun'];
const NEW = ['Topic::Food & drink', 'Level::Beginner', 'POS::Noun'];

const at = (minutes: number) => STARTER_SEED_EPOCH_MS + minutes * 60_000;
/** A device whose clock is `minutes` past the seed epoch; 0 seeds at the epoch, like a new one. */
const device = (id: string, minutes = 0) =>
  createEventFactory(id, 0, createHlcState(id, at(minutes)));

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
}

/** The deck as 1.4.0 seeded it (`current` for today's release). */
async function seed(factory: EventFactory, release: 'old' | 'current' = 'old') {
  const info = must(findStarterDeck(SLUG), SLUG);
  const content = await loadStarterDeck(SLUG);
  if (release === 'current') return buildStarterDeckEvents(factory, info, content);
  const old = must(LEGACY_TAGS[SLUG], 'old tags').notes;
  const notes = content.notes.map((n) => ({ ...n, tags: [...must(old[n.key], n.key)] }));
  return buildStarterDeckEvents(factory, { ...info, version: '1.4.0' }, { ...content, notes });
}

function inTurn(...logs: KnownEvent[][]): CollectionState {
  const state = createEmptyState();
  for (const log of logs) applyEvents(state, log);
  return state;
}

function everyOrder(logs: KnownEvent[][]): KnownEvent[][][] {
  if (logs.length <= 1) return [logs];
  return logs.flatMap((log, i) =>
    everyOrder([...logs.slice(0, i), ...logs.slice(i + 1)]).map((rest) => [log, ...rest]),
  );
}

/** The events of a launch on a device holding `state`. */
async function upgrade(factory: EventFactory, state: CollectionState, minutes: number) {
  const events: KnownEvent[] = [];
  for (const info of starterDecksDueForUpgrade(state)) {
    const plan = planStarterDeckUpgrade(
      state,
      info,
      await loadStarterDeck(info.slug),
      await loadStarterLegacyGlosses(),
      LEGACY_TAGS,
    );
    if (plan) events.push(...buildStarterDeckUpgradeEvents(factory, plan, at(minutes)));
  }
  return events;
}

const setTags = (factory: EventFactory, tags: string[], minutes: number): KnownEvent[] => [
  factory.create(
    'NoteUpserted',
    { note_id: NOTE_ID, deck_id: DECK_ID, source_key: KEY, fields: {}, tags },
    at(minutes),
  ),
];

const tagsOf = (state: CollectionState) => must(state.notes.get(NOTE_ID), KEY).tags;

/** Replays the logs in every order, and through a snapshot, expecting `tags` each time. */
function expectTags(logs: KnownEvent[][], tags: string[]): void {
  for (const order of everyOrder(logs)) expect(tagsOf(inTurn(...order))).toEqual(tags);
  const whole = inTurn(...logs);
  expect(tagsOf(deserializeCollectionState(serializeCollectionState(whole)))).toEqual(tags);
  const [first = [], ...rest] = logs;
  const hydrated = deserializeCollectionState(serializeCollectionState(inTurn(first)));
  for (const log of rest) applyEvents(hydrated, log);
  expect(tagsOf(hydrated)).toEqual(tags);
}

describe('the Korean starter deck’s tags', () => {
  it('gives every word one of 12 topics, the level and a part of speech', async () => {
    const { notes } = await loadStarterDeck(SLUG);
    const topics = new Set<string>();
    for (const { key, tags } of notes) {
      const named = (parent: string) => tags.filter((tag) => tag.startsWith(`${parent}::`));
      expect(named('Topic'), key).toHaveLength(1);
      expect(named('Level'), key).toEqual(['Level::Beginner']);
      expect(named('POS').length, key).toBeGreaterThan(0);
      expect(named('Topic').length + 1 + named('POS').length, key).toBe(tags.length);
      topics.add(must(named('Topic')[0], key));
    }
    expect(topics.size).toBe(12);
  });

  it('opens the deck map on the topics, by the rules every deck follows', async () => {
    const progress = computeDeckTopicProgress(
      inTurn(await seed(device('dev-a'), 'current')),
      DECK_ID,
    );
    const grouping = must(defaultGrouping(progress, deckGroupings(progress)), 'grouping');
    expect(grouping.names).toEqual(['Topic']);
    expect(grouping.topics).toHaveLength(12);
    expect(grouping.topics.map((t) => t.label)).toContain('Food & drink');
    expect(grouping.rest.total).toBe(0);
  });
});

describe('a deck seeded before 1.5.0', () => {
  it('gets the current tags on every untouched note, once', async () => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const state = inTurn(seeded);
    expect(tagsOf(state)).toEqual(OLD);
    applyEvents(state, await upgrade(a, state, 10));
    for (const { key, tags } of (await loadStarterDeck(SLUG)).notes) {
      expect(state.notes.get(deriveNoteId(DECK_ID, key))?.tags, key).toEqual(tags);
    }
    expect(await upgrade(a, state, 20)).toEqual([]);
  });

  it('keeps a tag the user added, and their place for it after the new ones', async () => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const edit = setTags(a, [...OLD, 'exam'], 5);
    const up = await upgrade(a, inTurn(seeded, edit), 10);
    expectTags([seeded, edit, up], [...NEW, 'exam']);
  });

  it.each([
    ['took one off', ['nikl-a']],
    ['replaced them', ['mine']],
    ['cleared them', []],
  ])('leaves the tags alone when the user %s', async (_name, tags) => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const edit = setTags(a, tags, 5);
    const up = await upgrade(a, inTurn(seeded, edit), 10);
    expectTags([seeded, edit, up], tags);
  });

  it.each([
    ['before', 5],
    ['after', 30],
  ])('a tag edit the upgrade had not seen, made %s it, wins in every order', async (_n, when) => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const up = await upgrade(a, inTurn(seeded), 10);
    const edit = setTags(device('dev-b'), ['mine'], when);
    expectTags([seeded, up, edit], ['mine']);
  });

  it('keeps an automatic leech tag, added before or after the upgrade', async () => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const leech = (minutes: number): KnownEvent[] => [
      device('dev-b').create(
        'NoteTagsAdded',
        { note_id: NOTE_ID, tags: ['leech'], reason: 'leech' },
        at(minutes),
      ),
    ];
    const before = leech(5);
    expectTags([seeded, before, await upgrade(a, inTurn(seeded, before), 10)], [...NEW, 'leech']);
    expectTags([seeded, await upgrade(a, inTurn(seeded), 10), leech(20)], [...NEW, 'leech']);
  });

  it('agrees when two devices upgrade, one of them after an edit the other had not seen', async () => {
    const a = device('dev-a');
    const b = device('dev-b');
    const seeded = await seed(a);
    const edit = setTags(b, [...OLD, 'exam'], 5);
    const upA = await upgrade(a, inTurn(seeded), 20);
    const upB = await upgrade(b, inTurn(seeded, edit), 10);
    expectTags([seeded, edit, upA, upB], [...NEW, 'exam']);
  });

  it('shows the new tags when an older app seeded the deck again later', async () => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const up = await upgrade(a, inTurn(seeded), 10);
    const later = await seed(device('dev-b', 60));
    expectTags([seeded, up, later], NEW);
    // The same with a deck that had the new tags from the start: the next launch puts them back.
    const current = await seed(a, 'current');
    const state = inTurn(current, later);
    const recheck = await upgrade(a, state, 90);
    expectTags([current, later, recheck], NEW);
  });

  it('ignores a malformed tags upgrade', async () => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const bad = [{ value: 'x', base_hlc: '' }, { value: [1], base_hlc: '' }, { value: NEW }, null];
    for (const tags of bad) {
      const event = a.create('StarterNoteUpgraded', { note_id: NOTE_ID, fields: {} }, at(5));
      const broken = { ...event, payload: { note_id: NOTE_ID, fields: {}, tags } };
      expect(tagsOf(inTurn(seeded, [broken as unknown as KnownEvent]))).toEqual(OLD);
    }
  });
});

describe('a tags-only upgrade on other builds and threads', () => {
  it('reaches the main thread through a worker patch', async () => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const worker = inTurn(seeded);
    const main = deserializeCollectionState(serializeCollectionState(worker));
    mergeStatePatch(main, computeStatePatch(worker, await upgrade(a, worker, 10)));
    expect(tagsOf(main)).toEqual(NEW);
  });

  it('shows once a snapshot from a build that only kept the event is opened', async () => {
    const a = device('dev-a');
    const old = inTurn(await seed(a));
    const up = await upgrade(a, old, 10);
    // An older build applies the other events and keeps this one as an unknown event.
    old.unknownEvents.push(...(up as unknown as typeof old.unknownEvents));
    expect(tagsOf(old)).toEqual(OLD);
    expect(tagsOf(deserializeCollectionState(serializeCollectionState(old)))).toEqual(NEW);
  });
});

describe('Study Sets that name an old starter tag', () => {
  type Logs = { seeded: KnownEvent[]; saved: KnownEvent[]; up: KnownEvent[] };
  const save = (factory: EventFactory, filter: CardFilter, minutes: number) => [
    factory.create(
      'StudySetSaved',
      { set_id: 's', name: 'Mine', filter, mode: 'schedule' },
      at(minutes),
    ),
  ];
  async function upgradedLogs(filter: CardFilter, own: KnownEvent[] = []): Promise<Logs> {
    const a = device('dev-a');
    const seeded = [...(await seed(a)), ...own];
    const saved = save(a, filter, 5);
    return { seeded, saved, up: await upgrade(a, inTurn(seeded, saved), 10) };
  }
  const setIn = (state: CollectionState) => must(listStudySets(state)[0], 'set').filter;
  const tagsIn = (filter: CardFilter) =>
    [...(filter.categories?.tags ?? [])].sort(compareCodeUnits);
  const ctx = { nowMs: at(100), tzOffsetMinutes: 0 };
  const DECK = { deckIds: [DECK_ID] };

  it.each<[string, CardFilter, string, string[]]>([
    [
      'any, this deck',
      { ...DECK, categories: { mode: 'any', tags: ['verb'] } },
      'any',
      ['pos::verb', 'verb'],
    ],
    [
      'any, every deck',
      { categories: { mode: 'any', tags: ['verb', 'x'] } },
      'any',
      ['pos::verb', 'verb', 'x'],
    ],
    [
      'none',
      { ...DECK, categories: { mode: 'none', tags: ['numeral'] } },
      'none',
      ['numeral', 'pos::number'],
    ],
    [
      'all of one tag',
      { categories: { mode: 'all', tags: ['verb'] } },
      'any',
      ['pos::verb', 'verb'],
    ],
    [
      'all of several, this deck',
      { ...DECK, categories: { mode: 'all', tags: ['nikl-a', 'verb'] } },
      'all',
      ['level::beginner', 'pos::verb'],
    ],
    [
      'all of several, every deck',
      { categories: { mode: 'all', tags: ['nikl-a', 'verb'] } },
      'all',
      ['nikl-a', 'verb'],
    ],
    [
      'another deck',
      { deckIds: ['other'], categories: { mode: 'any', tags: ['verb'] } },
      'any',
      ['verb'],
    ],
    ['other tags', { categories: { mode: 'any', tags: ['exam'] } }, 'any', ['exam']],
  ])('are read with the new one (%s)', async (_name, filter, mode, tags) => {
    const { seeded, saved, up } = await upgradedLogs(filter);
    for (const order of everyOrder([seeded, saved, up])) {
      const next = setIn(inTurn(...order));
      expect(next.categories?.mode).toBe(mode);
      expect(tagsIn(next)).toEqual(tags);
    }
    expect(up.some((e) => e.type === 'StudySetSaved')).toBe(false);
  });

  it('keep the user’s own words, and words whose tags they changed', async () => {
    const b = device('dev-b');
    const own = setTags(b, ['noun'], 1);
    const mine: KnownEvent = b.create(
      'NoteUpserted',
      {
        note_id: 'mine',
        deck_id: DECK_ID,
        source_key: 'mine',
        fields: { word: '나비' },
        tags: ['noun'],
      },
      at(2),
    );
    const filter: CardFilter = { ...DECK, categories: { mode: 'any', tags: ['noun'] } };
    const { seeded, saved, up } = await upgradedLogs(filter, [...own, mine]);
    const before = inTurn(seeded, saved);
    const after = inTurn(seeded, saved, up);
    const old = filterNoteIds(before, setIn(before), ctx);
    const now = filterNoteIds(after, setIn(after), ctx);
    expect([...old].filter((id) => !now.has(id))).toEqual([]);
    expect(now.has('mine') && now.has(NOTE_ID)).toBe(true);
  });

  it('an edit made elsewhere before the upgrade synced is never lost, in any order', async () => {
    const { seeded, saved, up } = await upgradedLogs({
      categories: { mode: 'any', tags: ['verb'] },
    });
    const edit = save(
      device('dev-b'),
      { ...DECK, states: ['due'], categories: { mode: 'any', tags: ['verb'] } },
      7,
    );
    for (const order of everyOrder([seeded, saved, up, edit])) {
      const next = setIn(inTurn(...order));
      expect(next.states).toEqual(['due']);
      expect(next.deckIds).toEqual([DECK_ID]);
      expect(tagsIn(next)).toEqual(['pos::verb', 'verb']);
    }
  });

  it('saved after the upgrade are read as saved', async () => {
    const { seeded, saved, up } = await upgradedLogs({});
    const later = save(device('dev-b'), { categories: { mode: 'any', tags: ['verb'] } }, 20);
    expect(tagsIn(setIn(inTurn(seeded, saved, up, later)))).toEqual(['verb']);
  });

  it('ignore malformed renames', async () => {
    const a = device('dev-a');
    const seeded = await seed(a);
    const saved = save(a, { categories: { mode: 'any', tags: ['verb'] } }, 5);
    for (const tag_renames of [null, 'x', ['verb'], { verb: 1 }, { verb: ' ' }]) {
      const event = a.create(
        'StarterDeckUpgraded',
        { deck_id: DECK_ID, package_version: '1.5.0' },
        at(9),
      );
      const bad = { ...event, payload: { ...event.payload, tag_renames } } as unknown as KnownEvent;
      expect(tagsIn(setIn(inTurn(seeded, saved, [bad])))).toEqual(['verb']);
    }
  });
});
