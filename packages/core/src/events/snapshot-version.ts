/**
 * Version of `SerializedCollectionState`, kept apart from `snapshot.ts` (and from the checks in
 * `snapshot-format.ts`) so the sync engine can check a snapshot without loading the serializer,
 * and the storages can name their snapshot key without loading either.
 *
 * 2: every media entry has its `media:<hash>:added` register (Check media). A version 1 snapshot
 * comes from a build without `MediaRemoved` and lacks those registers, so a removal could beat a
 * newer add on a device that starts from it (see `snapshotLacksMediaRecords`).
 *
 * 3: a `deck:<id>:settings:<key>` register comes only from a `DeckSettingsChanged`, and a
 * `DeckCreated`'s settings sit in `deck:<id>:created:<key>` (#146). A build before #146 put both
 * in the settings register, so a version 2 snapshot can't say which event set it (see
 * `snapshotLacksDeckSettingsRecords`). The shape is unchanged: only the meaning is.
 *
 * 4: a note field register that holds a `starter_seed` write off the seed epoch has a matching
 * `note:<id>:seedfield:<name>` register, so an edit still beats it (`starter-upgrades.ts`). A
 * build before that ordered such a seed by HLC alone and wrote no seed register, so in a version
 * 3 snapshot the seed reads as an edit (see `snapshotLacksStarterSeedRecords`). The shape is
 * unchanged: only the meaning is.
 *
 * 5: the same for a note's tags and deck: a `note:<id>:tags` or `note:<id>:deck_id` register that
 * holds a `starter_seed` write off the epoch has a matching `note:<id>:seedtags` or
 * `note:<id>:seeddeck` register. A version 4 snapshot has none, so a seed reads as an edit there.
 *
 * 6: `DeckDeleted` is applied, not kept in `unknownEvents`: its tombstone is the
 * `deck:<id>:deleted` register, and the decks and notes it hides move to `deletedDecks` /
 * `deletedNotes`. A build that predates it would read such a snapshot without them, so the sync
 * engine never hands it a snapshot newer than it knows. A version 5 snapshot with a `DeckDeleted`
 * in `unknownEvents` applies it on hydration (`applyDeckDeletesFromUnknown`).
 */
export const SERIALIZED_STATE_FORMAT_VERSION = 6;

/**
 * Version of the snapshot a device stores for itself, which names its key (`localSnapshotKeys`).
 * Up to 6 it was `SERIALIZED_STATE_FORMAT_VERSION`, and the record was that plain JSON state.
 *
 * 7: the reviews are packed (`PackedCollectionState`, `review-pack.ts`). The rest, and what its
 * `formatVersion` says about the state's meaning, are as in the JSON state, which cloud snapshots
 * and backups keep using.
 *
 * Raise it whenever `SERIALIZED_STATE_FORMAT_VERSION` is raised too: an older build must never
 * find a state it can't read under a key it knows.
 */
export const LOCAL_SNAPSHOT_FORMAT_VERSION = 7;

/** The last format whose local snapshot is stored under the unversioned key `latest`. */
const LAST_UNVERSIONED_FORMAT = 6;

/** The key of a plain JSON state (format 6 and older), which every earlier build reads. */
const PLAIN_SNAPSHOT_KEY = 'latest';

/** Whether a stored snapshot has its reviews packed (local format 7), not as plain JSON. */
export function isPackedSnapshot<P extends { packedReviews: unknown }>(
  snapshot: P | { reviewsByCard: unknown },
): snapshot is P {
  return 'packedReviews' in snapshot;
}

/**
 * The keys a device's local snapshot is stored under, the one this build writes first, then older
 * formats' keys to fall back to, newest first. Each format from 7 on has its own (`latest-v7`), so
 * a build never reads a snapshot written by a newer one: after a rollback it reads its own older
 * snapshot, and the newer build finds its own again once it is back. Formats up to 6 keep `latest`,
 * the key every build before this rule used: a build reverted past it must still find its
 * snapshot, which on a device that bootstrapped from a cloud snapshot is the only copy of the
 * history before that (CS-02). A format bump that wants to drop the older keys' snapshots once
 * its own is saved does so in the storages; until then they stay.
 *
 * So `latest` stays as the last format 6 build left it, except that a bootstrap from a cloud
 * snapshot writes it again (`syncRunner.ts`): the events an old one lacks are then not in the log.
 */
export function localSnapshotKeys(formatVersion = LOCAL_SNAPSHOT_FORMAT_VERSION): string[] {
  const keys: string[] = [];
  for (let v = formatVersion; v > LAST_UNVERSIONED_FORMAT; v--) keys.push(`latest-v${v}`);
  keys.push(PLAIN_SNAPSHOT_KEY);
  return keys;
}

/** The key `snapshot` is stored under: this build's for a packed one, `latest` for a plain one. */
export function localSnapshotKeyOf(
  snapshot: { packedReviews: unknown } | { reviewsByCard: unknown },
): string {
  return (isPackedSnapshot(snapshot) && localSnapshotKeys()[0]) || PLAIN_SNAPSHOT_KEY;
}
