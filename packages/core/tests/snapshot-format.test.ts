import { describe, expect, it } from 'vitest';
import {
  createEmptyState,
  localSnapshotKeys,
  SERIALIZED_STATE_FORMAT_VERSION,
  serializeCollectionState,
  snapshotIsNewerThanBuild,
} from '../src/index.ts';

describe('local snapshot keys, one per format (CS-04)', () => {
  it('this build keeps the key every earlier build used', () => {
    expect(localSnapshotKeys()).toEqual(localSnapshotKeys(SERIALIZED_STATE_FORMAT_VERSION));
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
