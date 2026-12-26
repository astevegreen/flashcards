import type { LocalCollectionState, SerializedStateBase } from './snapshot.ts';
import { isAtStarterSeedEpoch } from './starter-upgrades.ts';
import { SERIALIZED_STATE_FORMAT_VERSION } from './snapshot-version.ts';

export {
  isFullyPackedSnapshot,
  isPackedSnapshot,
  LOCAL_SNAPSHOT_FORMAT_VERSION,
  localSnapshotKeyOf,
  localSnapshotKeys,
  SERIALIZED_STATE_FORMAT_VERSION,
} from './snapshot-version.ts';

/**
 * True when `serialized` was written by a newer build than this one. It is never hydrated here:
 * its registers or tables may mean something this build doesn't know, and a save from here would
 * write them back without it. Boot replays the event log instead (`cold-start-replay.ts`).
 */
export function snapshotIsNewerThanBuild(serialized: SerializedStateBase): boolean {
  return serialized.formatVersion > SERIALIZED_STATE_FORMAT_VERSION;
}

/**
 * True when `serialized` is from a build before media removal and holds media without an add
 * register. Hydrating it can't tell when each file was added, so a device that has the full event
 * log (or the cloud segments) should replay those instead. Hydration still works: it falls back to
 * `restoreMediaAddRecords` in `snapshot.ts`.
 */
export function snapshotLacksMediaRecords(serialized: LocalCollectionState): boolean {
  if (serialized.formatVersion >= 2 || !('fieldHlcs' in serialized)) return false;
  return serialized.media.some(
    (m) => serialized.fieldHlcs[`media:${m.hash.toLowerCase()}:added`] === undefined,
  );
}

/**
 * True when `serialized` is a version 1 or 2 snapshot that holds a deck settings register. That
 * register may have come from a `DeckCreated` (a build before #146), which now loses to every
 * `DeckSettingsChanged`, so a device that has the full event log (or the cloud segments) should
 * replay those instead. A `deck:<id>:created:<key>` register doesn't clear it: a build with #146
 * that hydrated an older snapshot kept its registers and wrote version 2 too. Hydration still
 * works: it falls back to `restoreDeckCreateSettingsRecords` in `snapshot-upgrade.ts`.
 */
export function snapshotLacksDeckSettingsRecords(serialized: LocalCollectionState): boolean {
  if (serialized.formatVersion >= 3 || !('fieldHlcs' in serialized)) return false;
  return Object.keys(serialized.fieldHlcs).some(
    (key) => key.startsWith('deck:') && key.includes(':settings:'),
  );
}

/** A note's tags or deck register (`note:<id>:tags`, `note:<id>:deck_id`), not a field or tag add. */
const HEADER_REGISTER = /^note:[^:]+:(?:tags|deck_id)$/;

/**
 * True when `serialized` is a version 1 to 4 snapshot that holds a note field (version 1 to 3),
 * tags or deck register stamped after the seed epoch. That register may hold a starter seed's write that an older build let
 * beat an earlier edit, and the snapshot can't say which (it has no seed register), so a device
 * that has the full event log (or the cloud segments) should replay those instead. A register at
 * the epoch reads as a seed in every format (fresh sample and starter decks need no replay).
 * Hydration still works: such a register reads as an edit, as it did on the build that wrote it.
 */
export function snapshotLacksStarterSeedRecords(serialized: LocalCollectionState): boolean {
  if (serialized.formatVersion >= 5 || !('fieldHlcs' in serialized)) return false;
  // A version 4 snapshot has seed registers for fields, but not for tags and deck.
  const fieldsCovered = serialized.formatVersion >= 4;
  return Object.entries(serialized.fieldHlcs).some(
    ([key, hlc]) =>
      key.startsWith('note:') &&
      (HEADER_REGISTER.test(key) || (!fieldsCovered && key.includes(':field:'))) &&
      !isAtStarterSeedEpoch(hlc),
  );
}

/** True when a device with the full event log should replay it rather than hydrate `serialized`. */
export function snapshotNeedsLogReplay(serialized: LocalCollectionState): boolean {
  return (
    snapshotLacksMediaRecords(serialized) ||
    snapshotLacksDeckSettingsRecords(serialized) ||
    snapshotLacksStarterSeedRecords(serialized)
  );
}
