// One local snapshot per format (`localSnapshotKeys`, CS-04): builds of three formats share one
// IndexedDB database here, each with its own key list, as after an update and a rollback.
import 'fake-indexeddb/auto';
import type * as Core from '@flash/core';
import { createEmptyState, serializeLocalSnapshot } from '@flash/core';
import type { LocalSnapshotRecord } from '@flash/platform';
import Dexie from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DexieStorage } from '../src/storage/dexie-storage.ts';
import { LazyWebStorage } from '../src/storage/lazy-storage.ts';

const build = vi.hoisted(() => ({ keys: ['latest'] }));
vi.mock('@flash/core', async (importOriginal) => ({
  ...(await importOriginal<typeof Core>()),
  localSnapshotKeys: () => build.keys,
  localSnapshotKeyOf: (s: object) => ('packedReviews' in s && build.keys[0]) || 'latest',
}));

/** What `localSnapshotKeys` gives a build of `format`: its own key first, then each older one. */
const keysFor = (format: number): string[] =>
  [8, 7]
    .filter((f) => f <= format)
    .map((f) => `latest-v${f}`)
    .concat('latest');

/** The reviews of a packed snapshot, as formats after 6 have. */
const { packedReviews } = serializeLocalSnapshot(createEmptyState());

/** A snapshot as a build of `format` saves it. */
const snapshotOf = (format: number) =>
  format > 6
    ? { formatVersion: format, packedReviews }
    : { formatVersion: format, reviewsByCard: {} };

const record = (format: number): LocalSnapshotRecord =>
  ({ snapshot: snapshotOf(format), localSeq: format, savedAt: format }) as never;

const slugs: string[] = [];
afterEach(async () => {
  for (const slug of slugs.splice(0)) await Dexie.delete(`flashcards-db-${slug}`);
});

async function save(slug: string, format: number): Promise<void> {
  build.keys = keysFor(format);
  const storage = new DexieStorage(slug);
  await storage.setLocalSnapshot(record(format));
  storage.close();
}

/** What a build of `format` reads, through Dexie and through the boot reader (Dexie not loaded). */
async function read(slug: string, format: number) {
  build.keys = keysFor(format);
  const dexie = new DexieStorage(slug);
  const viaDexie = await dexie.getLocalSnapshot();
  dexie.close();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let loads = 0;
  const lazy = new LazyWebStorage(slug, {
    loadDexie: async () => {
      await gate;
      loads++;
      return import('../src/storage/dexie-storage.ts');
    },
  });
  const viaBootReader = await lazy.getLocalSnapshot();
  expect(loads).toBe(0);
  release();
  lazy.close();
  return { viaDexie, viaBootReader };
}

describe('web storage snapshot keys', () => {
  it('reads its own format, then older ones, never a newer one', async () => {
    const slug = `snapshot-keys-${Math.random().toString(36).slice(2, 8)}`;
    slugs.push(slug);
    await save(slug, 6);
    await save(slug, 8);

    const both = (format: number) => ({ viaDexie: record(format), viaBootReader: record(format) });
    expect(await read(slug, 7)).toEqual(both(6));
    await save(slug, 7);
    expect(await read(slug, 7)).toEqual(both(7));
    expect(await read(slug, 6)).toEqual(both(6));
    expect(await read(slug, 8)).toEqual(both(8));
  });
});
