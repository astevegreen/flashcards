export const SHOW_ANSWER_BUTTON_KEY = 'flash.showAnswerButton';

/**
 * True when the device's primary pointer is coarse (a phone, a tablet, the mobile app). A
 * touchscreen laptop keeps a fine primary pointer, so it counts as a PC here.
 */
export function primaryPointerIsCoarse(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    return false;
  }
}

/**
 * Whether Study shows the "Show Answer" button under the card. Device-local (never synced): on by
 * default on a PC, off on phones and the mobile app, where tapping the card reveals it.
 */
export function readShowAnswerButton(): boolean {
  try {
    const stored = globalThis.localStorage?.getItem(SHOW_ANSWER_BUTTON_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  } catch {
    // Storage blocked (private mode): fall back to the device default.
  }
  return !primaryPointerIsCoarse();
}

export function storeShowAnswerButton(show: boolean): void {
  try {
    globalThis.localStorage?.setItem(SHOW_ANSWER_BUTTON_KEY, show ? '1' : '0');
  } catch {
    // Storage blocked (private mode): the choice lasts for this session.
  }
}
