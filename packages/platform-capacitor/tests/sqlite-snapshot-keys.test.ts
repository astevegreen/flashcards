// One local snapshot per format (`localSnapshotKeys`, CS-04): builds of three formats share one
// database here, each with its own key list, as after an update and a rollback.
import type * as Core from '@flash/core';
import { createEmptyState, serializeLocalSnapshot } from '@flash/core';
import { LocalSnapshotUnreadableError, type LocalSnapshotRecord } from '@flash/platform';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CapacitorSqliteStorage, type SqliteDriver } from '../src/storage/sqlite-storage.ts';
import { InMemorySqliteDriver } from './support/in-memory-sqlite-driver.ts';
import { sqlJsDriver } from './support/sql-js-driver.ts';

const build = vi.hoisted(() => ({ keys: ['latest'] }));
vi.mock('@flash/core', async (importOriginal) => ({
  ...(await importOriginal<typeof Core>()),
  localSnapshotKeys: () => build.keys,
  localSnapshotKeyOf: (s: object) => ('packedReviews' in s && build.keys[0]) || 'latest',
}));

/** What `localSnapshotKeys` gives a build of each format. */
const FORMAT_KEYS: Record<number, string[]> = {
  6: ['latest'],
  7: ['latest-v7', 'latest'],
  8: ['latest-v8', 'latest-v7', 'latest'],
};

/** The packed columns of an empty local snapshot, as formats 7+ have. */
const { packedReviews, packedCards, packedFieldHlcs } = serializeLocalSnapshot(createEmptyState());

/** A snapshot as a build of `format` saves it. */
const snapshotOf = (format: number) => {
  if (format >= 8) return { formatVersion: format, packedReviews, packedCards, packedFieldHlcs };
  if (format === 7) return { formatVersion: format, packedReviews, cards: [], fieldHlcs: {} };
  return { formatVersion: format, reviewsByCard: {} };
};

const record = (format: number): LocalSnapshotRecord => ({
  snapshot: snapshotOf(format) as never,
  localSeq: format,
  savedAt: format,
});

/** Runs `task` as a build of `format`, on its own storage over the shared database. */
async function asBuild<T>(
  driver: SqliteDriver,
  format: number,
  task: (s: CapacitorSqliteStorage) => Promise<T>,
): Promise<T> {
  build.keys = FORMAT_KEYS[format] ?? [];
  return task(new CapacitorSqliteStorage(driver));
}

async function gens(driver: SqliteDriver): Promise<string[]> {
  const rows = await driver.query<{ gen: string }>(
    `SELECT DISTINCT gen FROM local_snapshot_chunks`,
  );
  return rows.map((r) => r.gen);
}

async function genOf(driver: SqliteDriver, metaKey: string): Promise<string> {
  const meta = await new CapacitorSqliteStorage(driver).getKv<{ gen: string }>(metaKey);
  if (!meta) throw new Error(`no ${metaKey}`);
  return meta.gen;
}

describe.each([
  ['in-memory driver', async (): Promise<SqliteDriver> => new InMemorySqliteDriver()],
  ['sql.js', sqlJsDriver],
])('CapacitorSqliteStorage snapshot keys (%s)', (_label, makeDriver) => {
  let driver: SqliteDriver;
  beforeEach(async () => {
    driver = await makeDriver();
    await asBuild(driver, 6, (s) => s.setLocalSnapshot(record(6)));
    await asBuild(driver, 8, (s) => s.setLocalSnapshot(record(8)));
  });

  it('reads its own format, then older ones, never a newer one', async () => {
    expect(await asBuild(driver, 7, (s) => s.getLocalSnapshot())).toEqual(record(6));
    await asBuild(driver, 7, (s) => s.setLocalSnapshot(record(7)));
    expect(await asBuild(driver, 7, (s) => s.getLocalSnapshot())).toEqual(record(7));
    expect(await asBuild(driver, 6, (s) => s.getLocalSnapshot())).toEqual(record(6));
    expect(await asBuild(driver, 8, (s) => s.getLocalSnapshot())).toEqual(record(8));
  });

  it("a write replaces only its own format's chunks, and sweeps chunks no format names", async () => {
    await asBuild(driver, 7, (s) => s.setLocalSnapshot(record(7)));
    const before = await gens(driver);
    expect(before).toHaveLength(3);
    const oldSeven = await genOf(driver, '__local_snapshot_meta:latest-v7');

    // A write cut off before its meta row left a chunk behind.
    await driver.execute(`INSERT INTO local_snapshot_chunks (gen, idx, chunk) VALUES (?, ?, ?)`, [
      'orphan',
      0,
      '{}',
    ]);
    await asBuild(driver, 7, (s) => s.setLocalSnapshot({ ...record(7), savedAt: 70 }));
    const after = await gens(driver);
    expect(after).toHaveLength(3);
    expect(after).not.toContain('orphan');
    expect(after).not.toContain(oldSeven);
    expect(after).toContain(await genOf(driver, '__local_snapshot_meta'));
    expect(after).toContain(await genOf(driver, '__local_snapshot_meta:latest-v8'));
    expect(await asBuild(driver, 8, (s) => s.getLocalSnapshot())).toEqual(record(8));
    expect(await asBuild(driver, 6, (s) => s.getLocalSnapshot())).toEqual(record(6));
  });

  it('passes over its own unreadable snapshot for an older one, and rejects when none reads', async () => {
    await driver.execute(`DELETE FROM local_snapshot_chunks WHERE gen = ?`, [
      await genOf(driver, '__local_snapshot_meta:latest-v8'),
    ]);
    // Marked, so boot checks that no history is missing with it.
    expect(await asBuild(driver, 8, (s) => s.getLocalSnapshot())).toEqual({
      ...record(6),
      newerUnreadable: true,
    });

    await driver.execute(`DELETE FROM local_snapshot_chunks WHERE gen = ?`, [
      await genOf(driver, '__local_snapshot_meta'),
    ]);
    const read = asBuild(driver, 8, (s) => s.getLocalSnapshot());
    await expect(read).rejects.toBeInstanceOf(LocalSnapshotUnreadableError);
    // The first one it couldn't read is the one reported.
    await expect(read).rejects.toThrow('Part 1 of 1 of the saved snapshot is missing.');
  });
});
