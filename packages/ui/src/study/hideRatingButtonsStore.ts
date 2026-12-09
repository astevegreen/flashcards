import { HIDE_RATING_BUTTONS_KEY } from './hideRatingButtons.ts';

/** Settings › Hide rating buttons, saved on this device only (Settings' lazy chunk). */
export function storeHideRatingButtons(hide: boolean): void {
  try {
    if (hide) globalThis.localStorage?.setItem(HIDE_RATING_BUTTONS_KEY, '1');
    else globalThis.localStorage?.removeItem(HIDE_RATING_BUTTONS_KEY);
  } catch {
    // Storage blocked (private mode): the choice lasts for this session.
  }
}
