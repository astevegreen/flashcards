import { createHash } from 'node:crypto';
import type { MediaBlob, Storage } from '@flash/platform';
import { describe, expect, it, vi } from 'vitest';
import { compareCodeUnits } from '../../core/src/compare.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  type CollectionState,
  type KnownEvent,
} from '../../core/src/index.ts';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '../../core/src/samples/decks.ts';
import {
  buildStarterDeckEvents,
  findStarterDeck,
  loadStarterDeck,
  STARTER_SEED_EPOCH_MS,
  starterDeckId,
} from '../../core/src/starters/index.ts';
import { deriveNoteId } from '../../core/src/ids.ts';
import {
  legacyStarterFields,
  loadStarterLegacyGlosses,
  starterDeckVersion,
} from '../../core/src/starters/upgrade.ts';
import * as starterUpgrade from '../src/onboarding/starterUpgrade.ts';
import {
  hasStarterDeck,
  runStarterDeckUpgradeAtLaunch,
} from '../src/onboarding/starterUpgradeLaunch.ts';
import { isLeechBackfillReady } from '../src/state/leechBackfillGate.ts';

const SLUG = 'starter-zh-common';
const newFactory = () =>
  createEventFactory('dev-a', 0, createHlcState('dev-a', STARTER_SEED_EPOCH_MS));

/** A collection holding the Mandarin starter deck as 1.1.0 seeded it. */
async function seeded110(): Promise<CollectionState> {
  const info = findStarterDeck(SLUG);
  if (!info) throw new Error('missing deck');
  const content = await loadStarterDeck(SLUG);
  const legacy = await loadStarterLegacyGlosses();
  const old = content.notes.map((n) => ({
    ...n,
    fields: legacyStarterFields(SLUG, n, legacy, '1.1.0') ?? n.fields,
  }));
  return applyEvents(
    createEmptyState(),
    buildStarterDeckEvents(newFactory(), { ...info, version: '1.1.0' }, { slug: SLUG, notes: old }),
  );
}

function launchOn(state: CollectionState) {
  const factory = newFactory();
  const emitted: (readonly KnownEvent[])[] = [];
  /** What the media store held when each batch was emitted, and what it holds now. */
  const stored = new Map<string, Uint8Array>();
  const storedAtEmit: string[][] = [];
  const emit = (events: readonly KnownEvent[]) => {
    emitted.push(events);
    storedAtEmit.push([...stored.keys()]);
    applyEvents(state, events);
  };
  const storage = {
    putMedia: (m: MediaBlob) => {
      stored.set(m.hash, m.bytes);
      return Promise.resolve();
    },
  } as Partial<Storage> as Storage;
  return {
    emitted,
    stored,
    storedAtEmit,
    launch: {
      getState: () => state,
      factory: { current: factory },
      emitEvents: { current: emit },
      storage,
    },
  };
}

const KO = 'starter-ko-core';
const CAT = 'nikl:고양이:noun';

/** A collection holding the Korean starter deck as 1.2.0 seeded it (no photos). */
async function seededKo120(): Promise<CollectionState> {
  const info = findStarterDeck(KO);
  if (!info) throw new Error('missing deck');
  const content = await loadStarterDeck(KO);
  const legacy = await loadStarterLegacyGlosses();
  const old = content.notes.map((n) => ({
    ...n,
    fields: legacyStarterFields(KO, n, legacy, '1.2.0') ?? n.fields,
  }));
  return applyEvents(
    createEmptyState(),
    buildStarterDeckEvents(newFactory(), { ...info, version: '1.2.0' }, { slug: KO, notes: old }),
  );
}

describe('starter photos reach a deck seeded before 1.3.0', () => {
  it('stores each photo before its MediaAdded and the image fields that use it', async () => {
    const content = await loadStarterDeck(KO);
    const media = content.media ?? [];
    expect(media.length).toBeGreaterThanOrEqual(2);
    const state = await seededKo120();
    const { emitted, stored, storedAtEmit, launch } = launchOn(state);

    await runStarterDeckUpgradeAtLaunch(launch);
    expect(emitted).toHaveLength(1);
    const events = emitted[0] ?? [];
    const added = events.filter((e) => e.type === 'MediaAdded').map((e) => e.payload.media.hash);
    const sortedAdded = added.toSorted(compareCodeUnits);
    expect(sortedAdded).toEqual(media.map((m) => m.hash).toSorted(compareCodeUnits));
    // The bytes were in the store before the batch, and each is the file its hash names.
    expect((storedAtEmit[0] ?? []).toSorted(compareCodeUnits)).toEqual(sortedAdded);
    for (const [hash, bytes] of stored) {
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
    }
    // MediaAdded comes first; every photo's note now shows it, as the catalog deck has it.
    const firstUpgrade = events.findIndex((e) => e.type === 'StarterNoteUpgraded');
    expect(events.findLastIndex((e) => e.type === 'MediaAdded')).toBeLessThan(firstUpgrade);
    for (const n of content.notes) {
      const note = state.notes.get(deriveNoteId(starterDeckId(KO), n.key));
      expect(note?.fields['image'] ?? '', n.key).toBe(n.fields['image'] ?? '');
      if (n.fields['image']) expect(state.media.has(n.fields['image'].slice(6))).toBe(true);
    }
  });

  it('emits MediaAdded only for stored bytes when a sync lands while the photos are stored', async () => {
    const state = await seededKo120();
    const { emitted, stored, storedAtEmit, launch } = launchOn(state);
    // Another device's edit of the cat's image arrives in the middle of the store.
    const noteId = deriveNoteId(starterDeckId(KO), CAT);
    const note = state.notes.get(noteId);
    if (!note) throw new Error('missing cat');
    const other = createEventFactory('dev-o', 0, createHlcState('dev-o', Date.now()));
    const put = launch.storage.putMedia.bind(launch.storage);
    let synced = false;
    launch.storage.putMedia = async (m) => {
      if (!synced) {
        synced = true;
        applyEvents(state, [
          other.create(
            'NoteUpserted',
            { note_id: noteId, deck_id: note.deck_id, source_key: CAT, fields: { image: '' } },
            Date.now(),
          ),
        ]);
      }
      await put(m);
    };

    await runStarterDeckUpgradeAtLaunch(launch);
    expect(synced).toBe(true);
    const events = emitted[0] ?? [];
    const added = events.flatMap((e) => (e.type === 'MediaAdded' ? [e.payload.media.hash] : []));
    expect(added.length).toBeGreaterThan(0);
    for (const hash of added) {
      expect(storedAtEmit[0]).toContain(hash);
      expect(stored.has(hash)).toBe(true);
    }
    // The final plan saw the synced edit: the cat keeps it and its photo is not announced.
    expect(state.notes.get(noteId)?.fields['image']).toBe('');
    const content = await loadStarterDeck(KO);
    const catHash = content.notes.find((n) => n.key === CAT)?.fields['image']?.slice(6);
    expect(added).not.toContain(catHash);
  });

  it('leaves an image the user set or cleared before the upgrade', async () => {
    const content = await loadStarterDeck(KO);
    const cat = content.notes.find((n) => n.key === CAT);
    expect(cat?.fields['image']).toMatch(/^media:[0-9a-f]{64}$/);
    const state = await seededKo120();
    const noteId = deriveNoteId(starterDeckId(KO), CAT);
    const note = state.notes.get(noteId);
    if (!note) throw new Error('missing cat');
    const factory = createEventFactory('dev-u', 0, createHlcState('dev-u', Date.now()));
    applyEvents(state, [
      factory.create(
        'NoteUpserted',
        {
          note_id: noteId,
          deck_id: note.deck_id,
          source_key: note.source_key,
          fields: { image: '' },
        },
        Date.now(),
      ),
    ]);
    const { emitted, launch } = launchOn(state);
    await runStarterDeckUpgradeAtLaunch(launch);
    const touched = (emitted[0] ?? []).some(
      (e) =>
        e.type === 'StarterNoteUpgraded' &&
        'image' in e.payload.fields &&
        e.payload.note_id === noteId,
    );
    expect(touched).toBe(false);
    expect(state.notes.get(noteId)?.fields['image']).toBe('');
  });
});

describe('starter-deck upgrade at launch', () => {
  it('upgrades a deck seeded from 1.1.0 once, through emitEvents', async () => {
    const info = findStarterDeck(SLUG);
    if (!info) throw new Error('missing deck');
    const content = await loadStarterDeck(SLUG);
    const state = await seeded110();
    const { emitted, launch } = launchOn(state);

    await expect(runStarterDeckUpgradeAtLaunch(launch)).resolves.toBe(true);
    expect(emitted).toHaveLength(1);
    expect(starterDeckVersion(state, info)).toBe(info.version);
    for (const n of content.notes) {
      const id = deriveNoteId(starterDeckId(SLUG), n.key);
      const ev = emitted[0]?.find(
        (e) => e.type === 'StarterNoteUpgraded' && e.payload.note_id === id,
      );
      expect(ev, n.key).toBeDefined();
    }
    for (const note of state.notes.values()) {
      const current = content.notes.find((n) => n.key === note.source_key);
      expect(note.fields).toEqual(current?.fields);
    }

    // A relaunch loads the upgrade again but writes nothing.
    await expect(runStarterDeckUpgradeAtLaunch(launch)).resolves.toBe(true);
    expect(emitted).toHaveLength(1);
  });

  it('only loads the upgrade when a deck came from the starter catalog', async () => {
    const load = vi.fn(() => Promise.resolve(starterUpgrade));
    const empty = createEmptyState();
    const samples = applyEvents(
      createEmptyState(),
      buildSampleDeckEvents(newFactory(), SAMPLE_SEED_EPOCH_MS),
    );
    expect(samples.decks.size).toBeGreaterThan(0);
    for (const state of [empty, samples]) {
      expect(hasStarterDeck(state)).toBe(false);
      await expect(runStarterDeckUpgradeAtLaunch(launchOn(state).launch, load)).resolves.toBe(
        false,
      );
    }
    expect(load).not.toHaveBeenCalled();

    const starter = await seeded110();
    expect(hasStarterDeck(starter)).toBe(true);
    await runStarterDeckUpgradeAtLaunch(launchOn(starter).launch, load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('passes a chunk that fails to load on to the caller, which logs it', async () => {
    const state = await seeded110();
    const { emitted, launch } = launchOn(state);
    const failed = runStarterDeckUpgradeAtLaunch(launch, () =>
      Promise.reject(new Error('offline')),
    );
    await expect(failed).rejects.toThrow('offline');
    expect(emitted).toHaveLength(0);
  });

  it('runs behind the leech-backfill sync gate: never before this launch’s sync completes', () => {
    const at = 1_800_000_000_000;
    const gate = (sync: Parameters<typeof isLeechBackfillReady>[0]) =>
      isLeechBackfillReady(sync, at);
    expect(gate({ provider: 'none', status: 'disconnected', readOnly: false })).toBe(true);
    const synced = { provider: 'google_drive', status: 'synced', readOnly: false } as const;
    expect(gate({ ...synced, lastSyncedAt: at - 1 })).toBe(false);
    expect(gate({ ...synced, lastSyncedAt: at + 1 })).toBe(true);
    expect(gate({ ...synced, readOnly: true, lastSyncedAt: at + 1 })).toBe(false);
  });
});
