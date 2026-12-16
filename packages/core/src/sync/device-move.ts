import type { HlcState } from '../hlc.ts';
import type { DeviceClock } from './device-clock.ts';
import type { SyncCursorState } from './types.ts';

/** What a collection copied onto another device stores before it writes anything there. */
export interface DeviceMove {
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
 * The old ID becomes one more remote device, pulled from what it had pushed on. The caller writes
 * every event of the old ID again under the new one, with the same `seq`, HLC and payload: a device
 * pushes only its own events, so without its whole history a later switch to another sync store
 * would leave that history behind. Other devices then get both copies of an event; that is
 * harmless, because replay folds equal payloads with equal HLCs once.
 *
 * `clock` must already be past every stored event of the old ID (`advanceClockPastOwnEvents`).
 */
export function moveToNewDevice(
  oldDeviceId: string,
  clock: DeviceClock,
  cursor: SyncCursorState | undefined,
  newDeviceId: string,
): DeviceMove {
  const hlc: HlcState = { ...clock.hlc, deviceId: newDeviceId };
  const moved = { seq: clock.seq, hlc };
  if (!cursor) return { clock: moved };

  // Exactly what was pushed: the engine also marks the device's own unpushed events as seen there.
  return {
    clock: moved,
    cursor: {
      ...cursor,
      lastPushedSeq: 0,
      lastPushedSegment: 0,
      pushedSegments: [],
      remoteWatermarks: withMark(cursor.remoteWatermarks, oldDeviceId, cursor.lastPushedSeq),
      remoteSegments: withMark(cursor.remoteSegments, oldDeviceId, cursor.lastPushedSegment),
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
