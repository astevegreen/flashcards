import {
  isPackedSnapshot,
  packedReviewsIntact,
  REVIEW_COLUMN_NAMES,
  REVIEW_COLUMNS,
  type LocalCollectionState,
  type PackedReviews,
} from '@flash/core/snapshot';
import { base64ToBytes, bytesToBase64 } from '@flash/platform-web/base64';

type ColumnName = keyof PackedReviews['columns'];

/**
 * A local snapshot as the text SQLite stores. Text is all the native bridges carry, so a packed
 * snapshot's typed arrays go as base64. Their bytes are in the machine's own order (little-endian
 * on every device the shells run on), and never leave this device.
 */
export function snapshotToJson(snapshot: LocalCollectionState): string {
  if (!isPackedSnapshot(snapshot)) return JSON.stringify(snapshot);
  const { packedReviews } = snapshot;
  const columns = Object.fromEntries(
    Object.entries(packedReviews.columns).map(([name, c]) => [
      name,
      bytesToBase64(new Uint8Array(c.buffer, c.byteOffset, c.byteLength)),
    ]),
  );
  return JSON.stringify({ ...snapshot, packedReviews: { ...packedReviews, columns } });
}

/** Throws when `json` isn't a whole snapshot: bad JSON, a column that isn't base64 text or is cut short. */
export function snapshotFromJson(json: string): LocalCollectionState {
  const snapshot = JSON.parse(json) as LocalCollectionState;
  if (!isPackedSnapshot(snapshot)) return snapshot;
  const { packedReviews } = snapshot;
  const text = packedReviews.columns as unknown as Record<ColumnName, unknown>;
  const bufferOf = (name: ColumnName) => {
    const column = text[name];
    // `atob` would read a number as text.
    if (typeof column !== 'string') throw new Error(`its review column ${name} is not text`);
    return base64ToBytes(column).buffer as ArrayBuffer;
  };
  packedReviews.columns = Object.fromEntries(
    REVIEW_COLUMN_NAMES.map((name) => [name, new REVIEW_COLUMNS[name](bufferOf(name))]),
  ) as unknown as PackedReviews['columns'];
  if (!packedReviewsIntact(packedReviews)) throw new Error('its reviews are not whole');
  return snapshot;
}
