export const REVEAL_MORE_HINT_KEY = 'flash.revealMoreHintDone';

/**
 * Whether this device is done with the one-line hint under "Reveal more" (the button was used or
 * the hint dismissed). Device-local, in `localStorage` (never synced as an event).
 */
export function readRevealMoreHintDone(): boolean {
  try {
    return globalThis.localStorage?.getItem(REVEAL_MORE_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function storeRevealMoreHintDone(): void {
  try {
    globalThis.localStorage?.setItem(REVEAL_MORE_HINT_KEY, '1');
  } catch {
    // Storage blocked (private mode): the hint stays away for this session.
  }
}
