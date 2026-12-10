import { compareHlc } from '../hlc.ts';
import { registerDeletions } from './register-map.ts';

/**
 * Card suspension (Phase 9) is stored as two grow-only HLC registers per card inside the
 * existing per-field HLC registry (`CollectionState.fieldHlcs`):
 *
 * - `card:<id>:suspend`   = max HLC of every `CardSuspended { card_id }`
 * - `card:<id>:unsuspend` = max HLC of every `CardUnsuspended { card_id }`
 *
 * A card is suspended when its suspend register is newer than its unsuspend register.
 * Max-merge is commutative, associative and idempotent, so any delivery order, duplicate or
 * chunking converges to the same answer, and the registers survive card rebuilds (note edits,
 * layout toggles) because they are keyed by the stable derived card id.
 *
 * Reusing `fieldHlcs` keeps the snapshot and sync formats unchanged: older builds already
 * serialize every `fieldHlcs` entry verbatim, and they keep the raw events in `unknownEvents`.
 */
export type SuspensionEventType = 'CardSuspended' | 'CardUnsuspended';

export function suspendRegisterKey(cardId: string): string {
  return `card:${cardId}:suspend`;
}

export function unsuspendRegisterKey(cardId: string): string {
  return `card:${cardId}:unsuspend`;
}

export function isSuspensionEventType(type: string): type is SuspensionEventType {
  return type === 'CardSuspended' || type === 'CardUnsuspended';
}

/** Reads `payload.card_id` defensively (events may come from any build or a hand-edited file). */
export function readSuspensionCardId(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const cardId = (payload as { card_id?: unknown }).card_id;
  return typeof cardId === 'string' && cardId.length > 0 ? cardId : undefined;
}

/**
 * Max-merges one suspension event into the registers. Returns the touched register key when
 * the register advanced, otherwise `undefined`. Malformed payloads are ignored (no throw).
 */
export function applySuspensionRegister(
  fieldHlcs: Map<string, string>,
  type: SuspensionEventType,
  payload: unknown,
  hlc: string,
): string | undefined {
  const cardId = readSuspensionCardId(payload);
  if (cardId === undefined || typeof hlc !== 'string' || hlc.length === 0) return undefined;
  const key = type === 'CardSuspended' ? suspendRegisterKey(cardId) : unsuspendRegisterKey(cardId);
  const prev = fieldHlcs.get(key);
  if (prev !== undefined && compareHlc(hlc, prev) <= 0) return undefined;
  fieldHlcs.set(key, hlc);
  return key;
}

/** True when the card's newest `CardSuspended` is newer than its newest `CardUnsuspended`. */
export function isCardSuspendedIn(fieldHlcs: ReadonlyMap<string, string>, cardId: string): boolean {
  const suspendedAt = fieldHlcs.get(suspendRegisterKey(cardId));
  if (suspendedAt === undefined) return false;
  const unsuspendedAt = fieldHlcs.get(unsuspendRegisterKey(cardId));
  return unsuspendedAt === undefined || compareHlc(suspendedAt, unsuspendedAt) > 0;
}

/**
 * Per `fieldHlcs` map: its size and delete count (`RegisterMap.deletions`) when last scanned, and
 * the card ids with a `suspend` register then. A new register (from replay, a Worker patch,
 * hydration or a hand-built state) is a new key and changes the size; a removed one bumps the
 * delete count, even when an add brings the size back. Either makes the next read rescan. A plain
 * `Map` (a hand-built state) has no delete count: there only the size is compared. Only the
 * candidates are cached: whether each is suspended is read from the registers on every call, so
 * an unsuspend or a newer suspend of a known card needs no bookkeeping.
 */
const suspendCandidates = new WeakMap<ReadonlyMap<string, string>, [number, number, string[]]>();

/**
 * Every suspended card id (P2), in register insertion order. The scan for suspend registers is
 * cached per map (see `suspendCandidates`), so the study queue rebuilt after each rating, which
 * adds no register, no longer scans the whole registry (~120k keys at 20k cards).
 */
export function listSuspendedCardIds(fieldHlcs: ReadonlyMap<string, string>): Set<string> {
  let cached = suspendCandidates.get(fieldHlcs);
  const deletions = registerDeletions(fieldHlcs);
  if (cached?.[0] !== fieldHlcs.size || cached[1] !== deletions) {
    cached = [fieldHlcs.size, deletions, []];
    suspendCandidates.set(fieldHlcs, cached);
    for (const key of fieldHlcs.keys()) {
      const cardId = /^card:(.+):suspend$/.exec(key)?.[1];
      if (cardId !== undefined) cached[2].push(cardId);
    }
  }
  return new Set(cached[2].filter((cardId) => isCardSuspendedIn(fieldHlcs, cardId)));
}
