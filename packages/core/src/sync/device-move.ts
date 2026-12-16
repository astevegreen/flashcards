import type { HlcState } from '../hlc.ts';
import type { DeviceClock } from './device-clock.ts';
import type { SyncCursorState } from './types.ts';

/** What a collection copied onto another device stores before it writes anything there. */
export interface DeviceMove {
  /**
   * The old ID's events up to this `seq` are in the sync store (or the copy never synced: 0). The
   * ones after it are written again under the new ID, each with `seq - pushedSeq`.
   */
  pushedSeq: number;
  clock: DeviceClock;
  /** Absent when the copy has no cursor. */
  cursor?: SyncCursorState;
}

/**
 * Gives a copied collection (a phone restored from a backup) its own device ID (W04). The device it
 * was copied from may still be writing under `oldDeviceId`, and other devices skip an event
 * whose `(device, seq)` they have already pulled, so two writers under one ID lose each other's
 * events.
 *
 * The old ID becomes one more remote device, pulled from `pushedSeq` on. The copy may be older than
 * what that device has pushed since, or hold events it never pushed and never will (a lost phone),
 * so those are written again under the new ID. Both copies reach other devices when the old device
 * does push them; that is harmless, because replay folds equal payloads with equal HLCs once.
 *
 * `clock` must already be past every stored event of the old ID (`advanceClockPastOwnEvents`).
 */
export function moveToNewDevice(
  oldDeviceId: string,
  clock: DeviceClock,
  cursor: SyncCursorState | undefined,
  newDeviceId: string,
): DeviceMove {
  const pushedSeq = cursor?.lastPushedSeq ?? 0;
  const hlc: HlcState = { ...clock.hlc, deviceId: newDeviceId };
  const moved = { seq: Math.max(0, clock.seq - pushedSeq), hlc };
  if (!cursor) return { pushedSeq, clock: moved };

  // Exactly what was pushed: the engine also marks the device's own unpushed events as seen there.
  const remoteWatermarks = withMark(cursor.remoteWatermarks, oldDeviceId, pushedSeq);
  const remoteSegments = withMark(cursor.remoteSegments, oldDeviceId, cursor.lastPushedSegment);
  return {
    pushedSeq,
    clock: moved,
    cursor: {
      ...cursor,
      lastPushedSeq: 0,
      lastPushedSegment: 0,
      pushedSegments: [],
      remoteWatermarks,
      remoteSegments,
    },
  };
}

/** `marks` with `deviceId` at `value`, or without it at 0 (nothing seen). */
function withMark(
  marks: Readonly<Record<string, number>>,
  deviceId: string,
  value: number,
): Record<string, number> {
  const others = Object.entries(marks).filter(([id]) => id !== deviceId);
  return Object.fromEntries(value > 0 ? [...others, [deviceId, value]] : others);
}
