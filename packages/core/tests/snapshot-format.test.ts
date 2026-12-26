import { describe, expect, it } from 'vitest';
import {
  createEmptyState,
  LOCAL_SNAPSHOT_FORMAT_VERSION,
  localSnapshotKeyOf,
  localSnapshotKeys,
  SERIALIZED_STATE_FORMAT_VERSION,
  serializeCollectionState,
  serializeLocalSnapshot,
  snapshotIsNewerThanBuild,
} from '../src/index.ts';

describe('local snapshot keys, one per format (CS-04)', () => {
  it('up to format 6 a build uses the key every earlier build used', () => {
    expect(localSnapshotKeys(6)).toEqual(['latest']);
    expect(localSnapshotKeys(3)).toEqual(['latest']);
  });

  it('a later format writes its own key and falls back to older ones, never newer', () => {
    expect(localSnapshotKeys(7)).toEqual(['latest-v7', 'latest']);
    expect(localSnapshotKeys(9)).toEqual(['latest-v9', 'latest-v8', 'latest-v7', 'latest']);
    // A build at format 7 never reads what a format 8 build saved.
    expect(localSnapshotKeys(7)).not.toContain(localSnapshotKeys(8)[0]);
  });
});

describe('localSnapshotKeyOf', () => {
  const state = createEmptyState();

  it("a packed snapshot goes under this build's key, a plain one under the older builds'", () => {
    const [own, ...older] = localSnapshotKeys();
    expect(localSnapshotKeyOf(serializeLocalSnapshot(state))).toBe(own);
    expect(localSnapshotKeyOf(serializeCollectionState(state))).toBe('latest');
    expect(older).toEqual(['latest-v7', 'latest']);
  });

  it('the local format is always ahead of the state format it stores', () => {
    // A state format raised alone would land under a key an older build reads as its own.
    expect(LOCAL_SNAPSHOT_FORMAT_VERSION).toBeGreaterThan(SERIALIZED_STATE_FORMAT_VERSION);
  });
});

describe('snapshotIsNewerThanBuild', () => {
  it('is true only for a format above this build', () => {
    const current = serializeCollectionState(createEmptyState(), {});
    expect(snapshotIsNewerThanBuild(current)).toBe(false);
    expect(snapshotIsNewerThanBuild({ ...current, formatVersion: 1 })).toBe(false);
    expect(
      snapshotIsNewerThanBuild({
        ...current,
        formatVersion: SERIALIZED_STATE_FORMAT_VERSION + 1,
      }),
    ).toBe(true);
  });
});
