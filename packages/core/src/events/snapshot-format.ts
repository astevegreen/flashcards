import type { SerializedCollectionState } from './snapshot.ts';

/**
 * Version of `SerializedCollectionState`, kept apart from `snapshot.ts` so the sync engine can
 * check a snapshot without loading the serializer.
 *
 * 2: every media entry has its `media:<hash>:added` register (Check media). A version 1 snapshot
 * comes from a build without `MediaRemoved` and lacks those registers, so a removal could beat a
 * newer add on a device that starts from it (see {@link snapshotLacksMediaRecords}).
 *
 * 3: a `deck:<id>:settings:<key>` register comes only from a `DeckSettingsChanged`, and a
 * `DeckCreated`'s settings sit in `deck:<id>:created:<key>` (#146). A build before #146 put both
 * in the settings register, so a version 2 snapshot can't say which event set it (see
 * {@link snapshotLacksDeckSettingsRecords}). The shape is unchanged: only the meaning is.
 */
export const SERIALIZED_STATE_FORMAT_VERSION = 3;

/**
 * True when `serialized` is from a build before media removal and holds media without an add
 * register. Hydrating it can't tell when each file was added, so a device that has the full event
 * log (or the cloud segments) should replay those instead. Hydration still works: it falls back to
 * `restoreMediaAddRecords` in `snapshot.ts`.
 */
export function snapshotLacksMediaRecords(serialized: SerializedCollectionState): boolean {
  if (serialized.formatVersion >= 2) return false;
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
export function snapshotLacksDeckSettingsRecords(serialized: SerializedCollectionState): boolean {
  if (serialized.formatVersion >= 3) return false;
  return Object.keys(serialized.fieldHlcs).some(
    (key) => key.startsWith('deck:') && key.includes(':settings:'),
  );
}

/** True when a device with the full event log should replay it rather than hydrate `serialized`. */
export function snapshotNeedsLogReplay(serialized: SerializedCollectionState): boolean {
  return snapshotLacksMediaRecords(serialized) || snapshotLacksDeckSettingsRecords(serialized);
}
