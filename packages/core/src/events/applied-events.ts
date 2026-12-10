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
