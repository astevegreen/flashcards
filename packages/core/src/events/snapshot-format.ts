import type { SerializedCollectionState } from './snapshot.ts';
import { isAtStarterSeedEpoch } from './starter-upgrades.ts';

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
 *
 * 4: a note field register that holds a `starter_seed` write off the seed epoch has a matching
 * `note:<id>:seedfield:<name>` register, so an edit still beats it (`starter-upgrades.ts`). A
 * build before that ordered such a seed by HLC alone and wrote no seed register, so in a version
 * 3 snapshot the seed reads as an edit (see {@link snapshotLacksStarterSeedRecords}). The shape
 * is unchanged: only the meaning is.
 *
 * 5: the same for a note's tags and deck: a `note:<id>:tags` or `note:<id>:deck_id` register that
 * holds a `starter_seed` write off the epoch has a matching `note:<id>:seedtags` or
 * `note:<id>:seeddeck` register. A version 4 snapshot has none, so a seed reads as an edit there.
 *
 * 6: `DeckDeleted` is applied, not kept in `unknownEvents`: its tombstone and the floors it set
 * live in `fieldHlcs` (`deck:<id>:deleted`, `note:<id>:floor`, `card:<id>:floor`) and its deck,
 * notes, cards and reviews are gone (`deck-purge.ts`). A build that predates it would hydrate
 * such a snapshot without the gate and let an older event bring the deck's content back, so the
 * sync engine never hands it a snapshot newer than it knows. The shape is unchanged; a version 5
 * snapshot with a `DeckDeleted` in `unknownEvents` is upgraded on hydration.
 */
export const SERIALIZED_STATE_FORMAT_VERSION = 6;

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
export function snapshotLacksStarterSeedRecords(serialized: SerializedCollectionState): boolean {
  if (serialized.formatVersion >= 5) return false;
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
export function snapshotNeedsLogReplay(serialized: SerializedCollectionState): boolean {
  return (
    snapshotLacksMediaRecords(serialized) ||
    snapshotLacksDeckSettingsRecords(serialized) ||
    snapshotLacksStarterSeedRecords(serialized)
  );
}
