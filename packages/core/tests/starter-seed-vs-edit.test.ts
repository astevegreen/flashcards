import * as fc from 'fast-check';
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
import {
  deserializeCollectionState,
  SERIALIZED_STATE_FORMAT_VERSION,
  serializeCollectionState,
  snapshotLacksStarterSeedRecords,
  snapshotNeedsLogReplay,
} from '../src/events/snapshot.ts';
import { compareHlc } from '../src/hlc.ts';
import LEGACY_TAGS from '../src/starters/generated/legacy-tags.ts';
import { deriveNoteId } from '../src/ids.ts';
import {
  buildStarterDeckEvents,
  findStarterDeck,
  loadStarterDeck,
  STARTER_SEED_EPOCH_MS,
  starterDeckId,
  type StarterDeckContent,
} from '../src/starters/index.ts';
import {
  buildStarterDeckUpgradeEvents,
  legacyStarterFields,
  loadStarterLegacyGlosses,
  planStarterDeckUpgrade,
  starterDecksDueForUpgrade,
} from '../src/starters/upgrade.ts';

/**
 * The owner's rule (30 Nov 2026): a user's edit of a starter note's field always wins over a
 * starter seed of it, whatever the clocks; seeds order among themselves by HLC, and upgrades keep
 * their own order (`events/starter-upgrades.ts`).
 */

const slug = 'starter-ko-core';
const KEY = 'nikl:사람:noun';
const OTHER = 'nikl:나03:pronoun';
const NOTE_ID = deriveNoteId(starterDeckId(slug), KEY);

/** The value, or a test failure naming what was missing. */
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`missing ${what}`);
  return value;
}

/** One field write, for the property's expected winner. */
interface Write {
  hlc: string;
  value: string;
  seed: boolean;
}

/** The wall-time prefix of an HLC stamped at the seed epoch (see `formatHlc`). */
const EPOCH_WALL = `${STARTER_SEED_EPOCH_MS.toString(16).padStart(12, '0')}-`;
const minute = (m: number) => STARTER_SEED_EPOCH_MS + m * 60_000;
/** A device with no events yet: its seed stamps the epoch. */
const fresh = (id: string) => createEventFactory(id, 0, createHlcState(id, 0));
/** A device with events up to minute `m` after the epoch: its seed stamps that clock. */
const used = (id: string, m: number) => createEventFactory(id, 0, createHlcState(id, minute(m)));

async function deck() {
  const info = must(findStarterDeck(slug), slug);
  return { info, content: await loadStarterDeck(slug), legacy: await loadStarterLegacyGlosses() };
}

/** Today's seed of the deck (marked `starter_seed`, with its release marker). */
async function seed(factory: EventFactory): Promise<KnownEvent[]> {
  const { info, content } = await deck();
  return buildStarterDeckEvents(factory, info, content);
}

/** Today's seed code writing the 1.0.0 text: a seed an upgrade still applies to. */
async function oldSeed(factory: EventFactory): Promise<KnownEvent[]> {
  const { info, content, legacy } = await deck();
  const old: StarterDeckContent = {
    slug,
    notes: content.notes.map((n) => ({
      ...n,
      fields: must(legacyStarterFields(slug, n, legacy, '1.0.0'), n.key),
    })),
  };
  return buildStarterDeckEvents(factory, { ...info, version: '1.0.0' }, old);
}

/** `events` as a build before `starter_seed` wrote them. */
function unflagged(events: KnownEvent[]): KnownEvent[] {
  return events.map((ev) => {
    if (ev.type !== 'NoteUpserted') return ev;
    const payload = { ...ev.payload };
    delete payload.starter_seed;
    return { ...ev, payload };
  });
}

function editAt(factory: EventFactory, m: number, fields: Record<string, string>): KnownEvent {
  return factory.create(
    'NoteUpserted',
    { note_id: NOTE_ID, deck_id: starterDeckId(slug), source_key: KEY, fields },
    minute(m),
  );
}

function replay(...logs: KnownEvent[][]): CollectionState {
  return applyEvents(createEmptyState(), logs.flat());
}

/** Applies each log in its own `applyEvents` call, in the order given (one call sorts by HLC). */
function replayInTurn(...logs: KnownEvent[][]): CollectionState {
  const state = createEmptyState();
  for (const log of logs) applyEvents(state, log);
  return state;
}

function everyOrder<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) =>
    everyOrder([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  );
}

function fieldsOf(state: CollectionState, key = KEY): Record<string, string> {
  return { ...must(state.notes.get(deriveNoteId(starterDeckId(slug), key)), key).fields };
}

/** The registers and notes, which every device and every path must agree on. */
function converged(state: CollectionState) {
  const s = serializeCollectionState(state);
  return { fieldHlcs: s.fieldHlcs, notes: s.notes };
}

const seededFields = async (key = KEY) =>
  must((await deck()).content.notes.find((n) => n.key === key)?.fields, key);

describe('an unsynced edit beats another device’s later seed', () => {
  /** A seeds; the user edits on A; B, with earlier events, seeds later, before syncing. */
  async function race() {
    const a = fresh('dev-a');
    const seedA = await seed(a);
    const edit = editAt(a, 5, { meaning: 'my meaning' });
    const seedB = await seed(used('dev-b', 60));
    expect(compareHlc(edit.hlc, must(seedB[0], 'seed B').hlc)).toBeLessThan(0);
    return { seedA, edit, seedB };
  }

  it('the edit wins in every delivery order, the other fields keep the seed', async () => {
    const { seedA, edit, seedB } = await race();
    const expected = { ...(await seededFields()), meaning: 'my meaning' };
    const results = [
      ...everyOrder([seedA, [edit], seedB]).map((o) => replayInTurn(...o)),
      replay(seedA, [edit], seedB),
    ];
    for (const merged of results) {
      expect(fieldsOf(merged)).toEqual(expected);
      expect(fieldsOf(merged, OTHER)).toEqual(await seededFields(OTHER));
      expect(converged(merged)).toEqual(converged(must(results[0], 'first')));
    }
    // The register holds the edit; the seed register records B's seed.
    const merged = replay(seedA, [edit], seedB);
    expect(merged.fieldHlcs.get(`note:${NOTE_ID}:field:meaning`)).toBe(edit.hlc);
    expect(merged.fieldHlcs.get(`note:${NOTE_ID}:seedfield:meaning`)).toBe(
      seedB.find((e) => e.type === 'NoteUpserted' && e.payload.note_id === NOTE_ID)?.hlc,
    );
  });

  it('B’s edit after its own seed still wins over A’s older edit (edits stay LWW)', async () => {
    const { seedA, edit, seedB } = await race();
    const b = used('dev-b', 61);
    const later = editAt(b, 70, { meaning: 'B meaning' });
    for (const order of everyOrder([seedA, [edit], seedB, [later]])) {
      expect(fieldsOf(replayInTurn(...order))['meaning']).toBe('B meaning');
    }
  });

  it('an older build’s seed (no starter_seed) still orders by HLC, as before', async () => {
    const { seedA, edit, seedB } = await race();
    const legacyB = unflagged(seedB);
    const expected = await seededFields();
    for (const order of everyOrder([seedA, [edit], legacyB])) {
      expect(fieldsOf(replayInTurn(...order))).toEqual(expected);
    }
  });

  it('a snapshot hydrates to the same state as a full replay, and keeps the order', async () => {
    const { seedA, edit, seedB } = await race();
    const full = replay(seedA, [edit], seedB);
    // Round trip of the merged state.
    expect(converged(deserializeCollectionState(serializeCollectionState(full)))).toEqual(
      converged(full),
    );
    // The edit arrives after hydrating a snapshot that holds B's seed.
    const hydrated = deserializeCollectionState(serializeCollectionState(replay(seedA, seedB)));
    applyEvents(hydrated, [edit]);
    expect(converged(hydrated)).toEqual(converged(full));
    // B's seed arrives after hydrating a snapshot that holds the edit.
    const hydratedB = deserializeCollectionState(serializeCollectionState(replay(seedA, [edit])));
    applyEvents(hydratedB, seedB);
    expect(converged(hydratedB)).toEqual(converged(full));
  });

  it('a format 3 snapshot from an older build that let the seed win is replayed from the log', async () => {
    const { seedA, edit, seedB } = await race();
    const full = replay(seedA, [edit], seedB);
    // The older build applied B's marked seed by HLC alone: the seed holds the field register,
    // and there is no seed register. It wrote format 3.
    const old = serializeCollectionState(replay(seedA, [edit], unflagged(seedB)));
    old.formatVersion = 3;
    expect(old.fieldHlcs[`note:${NOTE_ID}:field:meaning`]).toBe(
      seedB.find((e) => e.type === 'NoteUpserted' && e.payload.note_id === NOTE_ID)?.hlc,
    );
    expect(Object.keys(old.fieldHlcs).some((k) => k.includes(':seedfield:'))).toBe(false);
    // Hydrated alone it can't tell the seed from an edit, so the edit stays hidden there.
    expect(fieldsOf(deserializeCollectionState(old))['meaning']).not.toBe('my meaning');
    // So a device with the log replays it (cold start and sync), which matches a full replay.
    expect(snapshotLacksStarterSeedRecords(old)).toBe(true);
    expect(snapshotNeedsLogReplay(old)).toBe(true);
    const replayed = replay(seedA, [edit], seedB);
    expect(converged(replayed)).toEqual(converged(full));
    expect(fieldsOf(replayed)['meaning']).toBe('my meaning');
    // Saved again, it is a current snapshot that needs no replay.
    const resaved = serializeCollectionState(replayed);
    expect(resaved.formatVersion).toBe(SERIALIZED_STATE_FORMAT_VERSION);
    expect(snapshotNeedsLogReplay(resaved)).toBe(false);
    // An older snapshot without note field registers needs no replay for this.
    expect(snapshotLacksStarterSeedRecords({ ...old, fieldHlcs: {} })).toBe(false);
  });

  it('reaches the main thread through a worker patch', async () => {
    const { seedA, edit, seedB } = await race();
    const worker = replay(seedA, [edit]);
    const main = replay(seedA, [edit]);
    mergeStatePatch(main, computeStatePatch(worker, seedB));
    expect(fieldsOf(main)['meaning']).toBe('my meaning');
    expect(serializeCollectionState(main)).toEqual(serializeCollectionState(worker));
  });
});

describe('a tag change or a deck move beats another device’s later seed', () => {
  const MOVED = 'deck-mine';

  /** A seeds; the user re-tags or moves the note on A; B, with earlier events, seeds later. */
  async function race(change: { tags?: string[]; deck_id?: string }) {
    const a = fresh('dev-a');
    const seedA = await seed(a);
    const edit = a.create(
      'NoteUpserted',
      {
        note_id: NOTE_ID,
        deck_id: change.deck_id ?? starterDeckId(slug),
        source_key: KEY,
        fields: {},
        ...(change.tags ? { tags: change.tags } : {}),
      },
      minute(5),
    );
    const seedB = await seed(used('dev-b', 60));
    const seedBNote = must(
      seedB.find((e) => e.type === 'NoteUpserted' && e.payload.note_id === NOTE_ID),
      'seed B note',
    );
    expect(compareHlc(edit.hlc, seedBNote.hlc)).toBeLessThan(0);
    return { seedA, edit, seedB, seedBNote };
  }

  const note = (state: CollectionState) => must(state.notes.get(NOTE_ID), 'note');

  it('a tag change wins in every delivery order, other notes keep the seed’s tags', async () => {
    const { seedA, edit, seedB } = await race({ tags: ['mine'] });
    const results = [
      ...everyOrder([seedA, [edit], seedB]).map((o) => replayInTurn(...o)),
      replay(seedA, [edit], seedB),
    ];
    const seededOther = must(
      replay(seedA).notes.get(deriveNoteId(starterDeckId(slug), OTHER)),
      'o',
    );
    for (const merged of results) {
      expect(note(merged).tags).toEqual(['mine']);
      expect(must(merged.notes.get(seededOther.id), 'other').tags).toEqual(seededOther.tags);
      expect(converged(merged)).toEqual(converged(must(results[0], 'first')));
    }
  });

  it('a deck move wins in every delivery order and the deck index follows', async () => {
    const { seedA, edit, seedB } = await race({ deck_id: MOVED });
    const results = [
      ...everyOrder([seedA, [edit], seedB]).map((o) => replayInTurn(...o)),
      replay(seedA, [edit], seedB),
    ];
    for (const merged of results) {
      expect(note(merged).deck_id).toBe(MOVED);
      expect(merged.noteIdsByDeck.get(MOVED)?.has(NOTE_ID)).toBe(true);
      expect(merged.noteIdsByDeck.get(starterDeckId(slug))?.has(NOTE_ID) ?? false).toBe(false);
      expect(converged(merged)).toEqual(converged(must(results[0], 'first')));
    }
  });

  it('records the seed in seed registers and hydrates and patches like a full replay', async () => {
    const { seedA, edit, seedB, seedBNote } = await race({ tags: ['mine'], deck_id: MOVED });
    const full = replay(seedA, [edit], seedB);
    expect(full.fieldHlcs.get(`note:${NOTE_ID}:tags`)).toBe(edit.hlc);
    expect(full.fieldHlcs.get(`note:${NOTE_ID}:seedtags`)).toBe(seedBNote.hlc);
    expect(full.fieldHlcs.get(`note:${NOTE_ID}:deck_id`)).toBe(edit.hlc);
    expect(full.fieldHlcs.get(`note:${NOTE_ID}:seeddeck`)).toBe(seedBNote.hlc);
    const hydrated = deserializeCollectionState(serializeCollectionState(replay(seedA, seedB)));
    applyEvents(hydrated, [edit]);
    expect(converged(hydrated)).toEqual(converged(full));
    const hydratedB = deserializeCollectionState(serializeCollectionState(replay(seedA, [edit])));
    applyEvents(hydratedB, seedB);
    expect(converged(hydratedB)).toEqual(converged(full));
    const worker = replay(seedA, [edit]);
    const main = replay(seedA, [edit]);
    mergeStatePatch(main, computeStatePatch(worker, seedB));
    expect(note(main).tags).toEqual(['mine']);
    expect(note(main).deck_id).toBe(MOVED);
    expect(serializeCollectionState(main)).toEqual(serializeCollectionState(worker));
  });

  it('an automatic tag add between the edit and the later seed converges in every order', async () => {
    const { seedA, edit, seedB } = await race({ tags: ['mine'] });
    const adder = used('dev-c', 30);
    const add = adder.create(
      'NoteTagsAdded',
      { note_id: NOTE_ID, tags: ['leech'], reason: 'leech' },
      minute(30),
    );
    expect(compareHlc(edit.hlc, add.hlc)).toBeLessThan(0);
    const results = everyOrder([seedA, [edit], [add], seedB]).map((o) => replayInTurn(...o));
    results.push(replay(seedA, [edit], [add], seedB));
    const first = must(results[0], 'first');
    for (const merged of results) {
      expect([...note(merged).tags].sort(compareCodeUnits)).toEqual(['leech', 'mine']);
      expect(converged(merged)).toEqual(converged(first));
    }
  });

  it('seeds still order by HLC among themselves, and an older build’s seed as before', async () => {
    const { seedA, seedB, seedBNote } = await race({ tags: ['x'] });
    const merged = replay(seedA, seedB);
    expect(merged.fieldHlcs.get(`note:${NOTE_ID}:tags`)).toBe(seedBNote.hlc);
    const legacy = replay(seedA, unflagged(seedB));
    expect(converged(legacy).fieldHlcs[`note:${NOTE_ID}:tags`]).toBe(seedBNote.hlc);
  });

  it('a format 4 snapshot with a tags or deck register off the epoch is replayed from the log', async () => {
    const { seedA, edit, seedB } = await race({ tags: ['mine'] });
    const old = serializeCollectionState(replay(seedA, [edit], seedB));
    old.formatVersion = 4;
    expect(snapshotLacksStarterSeedRecords(old)).toBe(true);
    expect(snapshotNeedsLogReplay(old)).toBe(true);
    // Field registers alone are covered in version 4; so is a snapshot with no off-epoch ones.
    const fieldsOnly = Object.fromEntries(
      Object.entries(old.fieldHlcs).filter(([k]) => k.includes(':field:')),
    );
    expect(snapshotLacksStarterSeedRecords({ ...old, fieldHlcs: fieldsOnly })).toBe(false);
    const resaved = serializeCollectionState(replay(seedA, [edit], seedB));
    expect(resaved.formatVersion).toBe(SERIALIZED_STATE_FORMAT_VERSION);
    expect(snapshotNeedsLogReplay(resaved)).toBe(false);
  });
});

describe('seed and edit on one device', () => {
  it('seed, then edit: the edit shows', async () => {
    const a = used('dev-a', 10);
    const s = await seed(a);
    const edit = editAt(a, 20, { notes: 'mine' });
    expect(fieldsOf(replay(s, [edit]))['notes']).toBe('mine');
  });

  it('edit, then the same deck seeded again at a later clock: the edit still shows', async () => {
    const a = fresh('dev-a');
    const first = await seed(a);
    const edit = editAt(a, 20, { notes: 'mine' });
    const again = await seed(a);
    expect(must(again[0], 'reseed').hlc > edit.hlc).toBe(true);
    for (const order of everyOrder([first, [edit], again])) {
      expect(fieldsOf(replayInTurn(...order))['notes']).toBe('mine');
    }
    // A field the user never edited takes the newer seed.
    expect(fieldsOf(replay(first, [edit], again))['meaning']).toBe(
      (await seededFields())['meaning'],
    );
  });

  it('two seeds order by HLC among themselves', async () => {
    const a = used('dev-a', 10);
    const b = used('dev-b', 20);
    const { info, content } = await deck();
    const notes = content.notes.map((n) =>
      n.key === KEY ? { ...n, fields: { ...n.fields, notes: 'seed B' } } : n,
    );
    const seedA = await seed(a);
    const seedB = buildStarterDeckEvents(b, info, { slug, notes });
    for (const order of everyOrder([seedA, seedB])) {
      expect(fieldsOf(replayInTurn(...order))['notes']).toBe('seed B');
    }
  });
});

describe('upgrades keep their order', () => {
  async function upgradeSeeing(factory: EventFactory, seen: KnownEvent[], m: number) {
    const { content, legacy } = await deck();
    const state = replay(seen);
    const out: KnownEvent[] = [];
    for (const info of starterDecksDueForUpgrade(state)) {
      const plan = must(planStarterDeckUpgrade(state, info, content, legacy, LEGACY_TAGS), 'plan');
      out.push(...buildStarterDeckUpgradeEvents(factory, plan, minute(m)));
    }
    return out;
  }

  it('an edit hidden from the upgrader behind a later seed beats the upgrade too', async () => {
    // A seeds 1.0.0 and the user edits it offline; B seeds 1.0.0 later and upgrades over its seed.
    const a = fresh('dev-a');
    const seedA = await oldSeed(a);
    const edit = editAt(a, 5, { notes: 'mine' });
    const b = used('dev-b', 60);
    const seedB = await oldSeed(b);
    const upB = await upgradeSeeing(b, seedB, 70);
    expect(upB.some((e) => e.type === 'StarterNoteUpgraded')).toBe(true);
    const expected = { ...(await seededFields()), notes: 'mine' };
    for (const order of everyOrder([seedA, [edit], seedB, upB])) {
      const merged = replayInTurn(...order);
      expect(fieldsOf(merged)).toEqual(expected);
      expect(fieldsOf(merged, OTHER)).toEqual(await seededFields(OTHER));
    }
    const full = replay(seedA, [edit], seedB, upB);
    expect(fieldsOf(deserializeCollectionState(serializeCollectionState(full)))).toEqual(expected);
  });

  it('an edit the upgrader saw, then upgraded over, still gives way to the upgrade', async () => {
    // The user's edit equals the old text (a revert); the upgrade saw that edit and replaced it.
    const a = fresh('dev-a');
    const seedA = await oldSeed(a);
    const oldNotes = must(fieldsOf(replay(seedA))['notes'], 'old notes');
    const revert = editAt(a, 5, { notes: oldNotes });
    const up = await upgradeSeeing(a, [...seedA, revert], 10);
    const seedB = await oldSeed(used('dev-b', 60));
    const expected = await seededFields();
    for (const order of everyOrder([seedA, [revert], up, seedB])) {
      expect(fieldsOf(replayInTurn(...order))).toEqual(expected);
    }
  });
});

describe('property: edits beat seeds in any delivery order', () => {
  const keys = [KEY, OTHER];

  /** Every write of each watched field (`key|field`), to compute the expected winner. */
  function recordWrites(writes: Map<string, Write[]>, events: KnownEvent[], legacy: boolean) {
    for (const ev of events) {
      if (ev.type !== 'NoteUpserted' || !keys.includes(ev.payload.source_key)) continue;
      // An older build's seed off the epoch reads as an edit.
      const seed = ev.payload.starter_seed === true || (legacy && ev.hlc.startsWith(EPOCH_WALL));
      for (const [field, value] of Object.entries(ev.payload.fields)) {
        const k = `${ev.payload.source_key}|${field}`;
        writes.set(k, [...(writes.get(k) ?? []), { hlc: ev.hlc, value, seed }]);
      }
    }
  }

  /** The newest edit, else the newest seed. */
  function expectedWinner(list: Write[]): string | undefined {
    const edited = list.filter((w) => !w.seed);
    let winner: Write | undefined;
    for (const w of edited.length > 0 ? edited : list) {
      if (winner === undefined || compareHlc(w.hlc, winner.hlc) > 0) winner = w;
    }
    return winner?.value;
  }

  function shuffle<T>(items: T[], shuffleSeed: number): T[] {
    const out = [...items];
    let r = shuffleSeed;
    for (let i = out.length - 1; i > 0; i -= 1) {
      r = (r * 1_103_515_245 + 12_345) % 2_147_483_648;
      const j = r % (i + 1);
      [out[i], out[j]] = [must(out[j], 'item'), must(out[i], 'item')];
    }
    return out;
  }

  it('converges on the newest edit per field, else the newest seed', async () => {
    const { info, content } = await deck();
    const seederArb = fc.record({
      // Minutes of earlier events on the device (undefined: a fresh install, at the epoch).
      clock: fc.option(fc.integer({ min: 1, max: 60 }), { nil: undefined }),
      // Whether this seed carries its own text for KEY's notes (to tell seeds apart).
      text: fc.constantFrom('seed text 1', 'seed text 2', undefined),
      legacy: fc.boolean(),
    });
    const editArb = fc.record({
      key: fc.constantFrom(...keys),
      field: fc.constantFrom('notes', 'meaning'),
      value: fc.constantFrom('mine', '', 'other'),
      minute: fc.integer({ min: 1, max: 80 }),
    });
    const ids = ['dev-0', 'dev-a', 'dev-m'];
    await fc.assert(
      fc.property(
        fc.array(seederArb, { minLength: 1, maxLength: ids.length }),
        fc.uniqueArray(editArb, { maxLength: 4, selector: (e) => e.minute }),
        fc.integer({ min: 0, max: 1_000_000 }),
        async (seeders, edits, shuffleSeed) => {
          const writes = new Map<string, Write[]>();
          const seeds = seeders.map((s, i) => {
            const id = must(ids[i], 'id');
            const factory = s.clock === undefined ? fresh(id) : used(id, s.clock);
            const notes = content.notes.map((n) =>
              n.key === KEY && s.text !== undefined
                ? { ...n, fields: { ...n.fields, notes: s.text } }
                : n,
            );
            const events = buildStarterDeckEvents(factory, info, { slug, notes });
            const sent = s.legacy ? unflagged(events) : events;
            recordWrites(writes, sent, s.legacy);
            return sent;
          });
          const editor = used('dev-e', 0);
          const editEvents = [...edits]
            .sort((x, y) => x.minute - y.minute)
            .map((e) =>
              editor.create(
                'NoteUpserted',
                {
                  note_id: deriveNoteId(starterDeckId(slug), e.key),
                  deck_id: starterDeckId(slug),
                  source_key: e.key,
                  fields: { [e.field]: e.value },
                },
                minute(e.minute),
              ),
            );
          recordWrites(writes, editEvents, false);
          const chunks = shuffle([...seeds, ...editEvents.map((e) => [e])], shuffleSeed);

          const inTurn = replayInTurn(...chunks);
          const batch = replay(...chunks);
          const hydrated = deserializeCollectionState(serializeCollectionState(inTurn));
          for (const [k, list] of writes) {
            const [key, field] = k.split('|') as [string, string];
            const expected = expectedWinner(list);
            for (const state of [inTurn, batch, hydrated]) {
              expect(fieldsOf(state, key)[field]).toBe(expected);
            }
          }
          expect(converged(batch)).toEqual(converged(inTurn));
          expect(converged(hydrated)).toEqual(converged(inTurn));
        },
      ),
      { numRuns: 40 },
    );
  }, 30_000);
});
