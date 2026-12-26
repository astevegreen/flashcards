import {
  CARD_COLUMN_NAMES,
  CARD_COLUMNS,
  FIELD_HLC_COLUMN_NAMES,
  FIELD_HLC_COLUMNS,
  isFullyPackedSnapshot,
  isPackedSnapshot,
  packedCardsIntact,
  packedFieldHlcsIntact,
  packedReviewsIntact,
  REVIEW_COLUMN_NAMES,
  REVIEW_COLUMNS,
  type LocalCollectionState,
} from '@flash/core/snapshot';
import { base64ToBytes, bytesToBase64 } from '@flash/platform-web/base64';

type TypedArrayView = ArrayBufferView<ArrayBufferLike>;
type TypedArrayCtor = new (buffer: ArrayBuffer) => TypedArrayView;

function encodeColumns(columns: Record<string, TypedArrayView>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(columns).map(([name, c]) => [
      name,
      bytesToBase64(new Uint8Array(c.buffer, c.byteOffset, c.byteLength)),
    ]),
  );
}

function decodeColumns<M extends Record<string, TypedArrayCtor>>(
  raw: unknown,
  names: readonly (keyof M & string)[],
  ctors: M,
  label: string,
): { [K in keyof M]: InstanceType<M[K]> } {
  if (!raw || typeof raw !== 'object') throw new Error(`its ${label} columns are missing`);
  const record = raw as Record<string, unknown>;
  return Object.fromEntries(
    names.map((name) => {
      const column = record[name];
      // `atob` would read a number as text.
      if (typeof column !== 'string') throw new Error(`its ${label} column ${name} is not text`);
      const ctor = ctors[name] as TypedArrayCtor;
      return [name, new ctor(base64ToBytes(column).buffer as ArrayBuffer)];
    }),
  ) as { [K in keyof M]: InstanceType<M[K]> };
}

/**
 * A local snapshot as the text SQLite stores. Text is all the native bridges carry, so a packed
 * snapshot's typed arrays go as base64. Their bytes are in the machine's own order (little-endian
 * on every device the shells run on), and never leave this device.
 */
export function snapshotToJson(snapshot: LocalCollectionState): string {
  if (!isPackedSnapshot(snapshot)) return JSON.stringify(snapshot);
  const packedReviews = {
    ...snapshot.packedReviews,
    columns: encodeColumns(snapshot.packedReviews.columns),
  };
  if (!isFullyPackedSnapshot(snapshot)) {
    return JSON.stringify({ ...snapshot, packedReviews });
  }
  return JSON.stringify({
    ...snapshot,
    packedReviews,
    packedCards: {
      ...snapshot.packedCards,
      columns: encodeColumns(snapshot.packedCards.columns),
    },
    packedFieldHlcs: {
      ...snapshot.packedFieldHlcs,
      columns: encodeColumns(snapshot.packedFieldHlcs.columns),
    },
  });
}

/** Throws when `json` isn't a whole snapshot: bad JSON, a column that isn't base64 text or is cut short. */
export function snapshotFromJson(json: string): LocalCollectionState {
  const snapshot = JSON.parse(json) as LocalCollectionState;
  if (!isPackedSnapshot(snapshot)) return snapshot;
  const { packedReviews } = snapshot;
  packedReviews.columns = decodeColumns(
    packedReviews.columns,
    REVIEW_COLUMN_NAMES,
    REVIEW_COLUMNS,
    'review',
  );
  if (!packedReviewsIntact(packedReviews)) throw new Error('its reviews are not whole');
  if ('packedCards' in snapshot || 'packedFieldHlcs' in snapshot) {
    if (!isFullyPackedSnapshot(snapshot)) {
      throw new Error('its packed cards/fieldHlcs are incomplete');
    }
    snapshot.packedCards.columns = decodeColumns(
      snapshot.packedCards.columns,
      CARD_COLUMN_NAMES,
      CARD_COLUMNS,
      'card',
    );
    if (!packedCardsIntact(snapshot.packedCards)) throw new Error('its cards are not whole');
    snapshot.packedFieldHlcs.columns = decodeColumns(
      snapshot.packedFieldHlcs.columns,
      FIELD_HLC_COLUMN_NAMES,
      FIELD_HLC_COLUMNS,
      'fieldHlc',
    );
    if (!packedFieldHlcsIntact(snapshot.packedFieldHlcs)) {
      throw new Error('its fieldHlcs are not whole');
    }
  } else if (
    !Array.isArray(snapshot.cards) ||
    !snapshot.fieldHlcs ||
    typeof snapshot.fieldHlcs !== 'object'
  ) {
    throw new Error('its v7 cards/fieldHlcs are missing');
  }
  return snapshot;
}
