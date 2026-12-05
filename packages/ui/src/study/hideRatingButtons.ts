import type { SwipeMapping } from './studyGestures.ts';

export const HIDE_RATING_BUTTONS_KEY = 'flash.hideRatingButtons';

/**
 * Whether any swipe rates. With every direction on Back or Nothing the buttons stay even when
 * hidden in Settings, or a card could not be rated by touch.
 */
export function hasRatingSwipe(mapping: SwipeMapping): boolean {
  return Object.values(mapping).some((action) => action !== 'back' && action !== 'none');
}

/**
 * Whether Study hides the Again / Hard / Good / Easy buttons after the reveal, so the learner rates
 * with swipes and the number keys. Device-local (never synced), off by default. Writing it lives
 * in `hideRatingButtonsStore.ts`, out of Study's initial bundle.
 */
export function readHideRatingButtons(): boolean {
  try {
    return globalThis.localStorage?.getItem(HIDE_RATING_BUTTONS_KEY) === '1';
  } catch {
    // Storage blocked (private mode): keep the buttons.
    return false;
  }
}
