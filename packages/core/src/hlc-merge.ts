import { HLC_MAX_COUNTER, type HlcState } from './hlc.ts';

// Parsing and merging remote HLCs is only needed by sync and imports, so it lives apart from
// `hlc.ts` (which the study screen needs to stamp events) and stays out of the initial chunk (§8).

export interface ParsedHlc {
  wallMs: number;
  counter: number;
  deviceId: string;
}

export function parseHlc(hlc: string): ParsedHlc {
  const firstDash = hlc.indexOf('-');
  const secondDash = firstDash === -1 ? -1 : hlc.indexOf('-', firstDash + 1);
  if (firstDash !== 12 || secondDash !== 17 || secondDash + 1 >= hlc.length) {
    throw new Error(`Invalid HLC format: ${hlc}`);
  }
  const wallMs = parseInt(hlc.slice(0, 12), 16);
  const counter = parseInt(hlc.slice(13, 17), 16);
  const deviceId = hlc.slice(18);
  if (Number.isNaN(wallMs) || Number.isNaN(counter)) {
    throw new Error(`Invalid HLC numeric components: ${hlc}`);
  }
  return { wallMs, counter, deviceId };
}

/**
 * How far ahead of this device's own clock a remote HLC may pull it (CS-06). A device whose clock
 * runs years ahead (dead RTC battery, a hand-set date) would otherwise drag every device's clock
 * forward for good. It also marks a clock as "looking wrong" for the learner-facing notice.
 */
export const MAX_CLOCK_DRIFT_MS = 24 * 60 * 60 * 1000;

/**
 * True when `seenWallMs` (a time this device has seen: an HLC wall or a review time) is more than
 * `MAX_CLOCK_DRIFT_MS` ahead of `nowMs`, so this device's clock, or the one that wrote it, is off.
 */
export function clockLooksWrong(nowMs: number, seenWallMs: number): boolean {
  return seenWallMs - nowMs > MAX_CLOCK_DRIFT_MS;
}

/**
 * Merge a remote HLC string into local HLC state.
 *
 * The remote wall time is adopted only up to `nowMs + MAX_CLOCK_DRIFT_MS`. This only decides how
 * this device stamps its next events; events already written keep their HLCs, so replay order is
 * unchanged. A capped remote counts as being at the cap with counter 0, and the result is still
 * strictly after `state`, so this device's HLCs stay strictly increasing.
 *
 * An HLC this device stamped itself (same device id: its live clock, or its own events pulled
 * back) is never capped: this device may already have handed out HLCs up to it, even far ahead
 * of today, and the result must come after every one of them.
 */
export function receiveHlc(
  state: HlcState,
  remoteHlc: string,
  nowMs: number = Date.now(),
): HlcState {
  const parsed = parseHlc(remoteHlc);
  const physical = Math.max(0, Math.floor(nowMs));
  const cap = parsed.deviceId === state.deviceId ? Infinity : physical + MAX_CLOCK_DRIFT_MS;
  const remote =
    parsed.wallMs > cap
      ? { wallMs: cap, counter: 0 }
      : { wallMs: parsed.wallMs, counter: parsed.counter };
  const maxWall = Math.max(state.wallMs, remote.wallMs, physical);

  let counter: number;
  if (maxWall === state.wallMs && maxWall === remote.wallMs) {
    counter = Math.max(state.counter, remote.counter) + 1;
  } else if (maxWall === state.wallMs) {
    counter = state.counter + 1;
  } else if (maxWall === remote.wallMs) {
    counter = remote.counter + 1;
  } else {
    counter = 0;
  }

  let wallMs = maxWall;
  if (counter > HLC_MAX_COUNTER) {
    wallMs += 1;
    counter = 0;
  }

  return { wallMs, counter, deviceId: state.deviceId };
}
