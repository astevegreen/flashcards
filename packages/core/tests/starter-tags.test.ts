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

describe('Study Sets that name an old starter tag', () => {
  async function upgradedFilter(filter: CardFilter): Promise<CardFilter> {
    const a = device('dev-a');
    const seeded = await seed(a);
    const saved = [
      a.create('StudySetSaved', { set_id: 's', name: 'Mine', filter, mode: 'schedule' }, at(5)),
    ];
    const state = inTurn(seeded, saved);
    applyEvents(state, await upgrade(a, state, 10));
    return must(listStudySets(state)[0], 'set').filter;
  }
  const tags = (filter: CardFilter) => [...(filter.categories?.tags ?? [])].sort(compareCodeUnits);

  it('get the new tag in its place when they are about this deck alone', async () => {
    const filter = await upgradedFilter({
      deckIds: [DECK_ID],
      categories: { mode: 'all', tags: ['nikl-a', 'verb'] },
    });
    expect(tags(filter)).toEqual(['level::beginner', 'pos::verb']);
    expect(filter.categories?.mode).toBe('all');
  });

  it('get it beside the old one when they reach other decks', async () => {
    expect(tags(await upgradedFilter({ categories: { mode: 'any', tags: ['verb'] } }))).toEqual([
      'pos::verb',
      'verb',
    ]);
  });

  it.each<[string, CardFilter]>([
    ['another deck', { deckIds: ['other'], categories: { mode: 'any', tags: ['verb'] } }],
    ['other tags', { categories: { mode: 'any', tags: ['exam'] } }],
    ['all of several tags anywhere', { categories: { mode: 'all', tags: ['verb'] } }],
  ])('stay as they are when they are about %s', async (_name, filter) => {
    expect(tags(await upgradedFilter(filter))).toEqual(filter.categories?.tags);
  });
});
