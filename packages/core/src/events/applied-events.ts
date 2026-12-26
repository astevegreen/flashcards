/**
 * The `[device, seq]` of each applied event, grouped by device in two parallel packed arrays
 * (`CollectionState.appliedEventOrigins`). A snapshot reads them to list the applied events its
 * watermarks don't cover (`SerializedCollectionState.seenEvents`).
 *
 * Kept apart from the `appliedEventIds` Set so marking an event applied allocates nothing per event
 * (a `Map` of `[device, seq]` tuples cost ~3x the memory of the Set alone on a full replay), and
 * as plain data so it copies like the rest of the state's Maps.
 */
export interface AppliedEventOrigins {
  ids: string[];
  seqs: number[];
}

/** What `markEventApplied` / `forgetAppliedEvent` change on `CollectionState`. */
interface AppliedEventsState {
  appliedEventIds: Set<string>;
  appliedEventOrigins: Map<string, AppliedEventOrigins>;
}

/** Records `id` as applied with its event's `device` and `seq`; no-op when already applied. */
export function markEventApplied(
  state: AppliedEventsState,
  id: string,
  device: string,
  seq: number,
): void {
  if (state.appliedEventIds.has(id)) return;
  state.appliedEventIds.add(id);
  let origins = state.appliedEventOrigins.get(device);
  if (origins === undefined) {
    origins = { ids: [], seqs: [] };
    state.appliedEventOrigins.set(device, origins);
  }
  origins.ids.push(id);
  origins.seqs.push(seq);
}

/** Forgets that `id` was applied (O(events of its device); only a snapshot upgrade calls it). */
export function forgetAppliedEvent(state: AppliedEventsState, id: string): void {
  if (!state.appliedEventIds.delete(id)) return;
  for (const origins of state.appliedEventOrigins.values()) {
    const at = origins.ids.indexOf(id);
    if (at < 0) continue;
    origins.ids.splice(at, 1);
    origins.seqs.splice(at, 1);
    return;
  }
}

/** Calls `visit` with each applied event's id, device and seq. */
export function forEachAppliedEvent(
  state: Pick<AppliedEventsState, 'appliedEventOrigins'>,
  visit: (id: string, device: string, seq: number) => void,
): void {
  for (const [device, { ids, seqs }] of state.appliedEventOrigins) {
    for (let i = 0; i < ids.length; i += 1) visit(ids[i] as string, device, seqs[i] as number);
  }
}

/** State slice needed to compact contiguous applied-event prefixes into `snapshotWatermarks`. */
export interface CompactableAppliedEventsState extends AppliedEventsState {
  snapshotWatermarks: Map<string, number>;
  snapshotEventCount: number;
  snapshotSeenEventCount: number;
}

function advanceDeviceWatermark(seqs: readonly number[], prevWm: number): number {
  const above = new Set<number>();
  for (const seq of seqs) {
    if (seq > prevWm) above.add(seq);
  }
  let wm = prevWm;
  while (above.has(wm + 1)) wm += 1;
  return wm;
}

function compactDeviceOrigins(
  state: CompactableAppliedEventsState,
  device: string,
  origins: AppliedEventOrigins,
  wm: number,
): number {
  const keptIds: string[] = [];
  const keptSeqs: number[] = [];
  let dropped = 0;
  for (let i = 0; i < origins.ids.length; i++) {
    const id = origins.ids[i] as string;
    const seq = origins.seqs[i] as number;
    if (seq > 0 && seq <= wm) {
      if (state.appliedEventIds.delete(id)) dropped += 1;
    } else {
      keptIds.push(id);
      keptSeqs.push(seq);
    }
  }
  if (keptIds.length === 0) {
    state.appliedEventOrigins.delete(device);
  } else {
    origins.ids = keptIds;
    origins.seqs = keptSeqs;
  }
  return dropped;
}

/**
 * Drops `appliedEventIds` / `appliedEventOrigins` entries covered by each device's contiguous
 * sequence prefix (`1..W` from the existing watermark) and folds them into `snapshotWatermarks`
 * and `snapshotEventCount` (optimization review P7). Preserves `getTotalAppliedEventCount(state)`
 * and keeps any out-of-order events past a gap or with `seq <= 0`. Returns the number of dropped
 * entries.
 */
export function compactAppliedEvents(state: CompactableAppliedEventsState): number {
  let totalDropped = 0;
  for (const [device, origins] of state.appliedEventOrigins) {
    const prevWm = state.snapshotWatermarks.get(device) ?? 0;
    const wm = advanceDeviceWatermark(origins.seqs, prevWm);
    if (wm === prevWm && !origins.seqs.some((seq) => seq > 0 && seq <= prevWm)) continue;
    if (wm > prevWm) state.snapshotWatermarks.set(device, wm);
    totalDropped += compactDeviceOrigins(state, device, origins, wm);
  }
  if (totalDropped > 0) {
    const shift = Math.min(state.snapshotSeenEventCount, totalDropped);
    state.snapshotEventCount += totalDropped - shift;
    state.snapshotSeenEventCount -= shift;
  }
  return totalDropped;
}
