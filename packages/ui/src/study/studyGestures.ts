import type { RatingButtonMode, ReviewRating } from '@flash/core';

export type SwipeDirection = 'left' | 'right' | 'up' | 'down';

/** What a swipe does: a rating, `back` (return to the previous card), or `none`. */
export type SwipeAction = 'again' | 'hard' | 'good' | 'easy' | 'back' | 'none';

export type SwipeMapping = Readonly<Record<SwipeDirection, SwipeAction>>;

export const SWIPE_MAPPING_KEY = 'flash.swipeActions';

export const DEFAULT_SWIPE_MAPPING: SwipeMapping = {
  left: 'good',
  right: 'back',
  up: 'easy',
  down: 'again',
};

const SWIPE_ACTIONS: ReadonlySet<unknown> = new Set([
  'again',
  'hard',
  'good',
  'easy',
  'back',
  'none',
]);

/** Parse the stored JSON; a missing or unknown value falls back to that direction's default. */
export function parseSwipeMapping(raw: string | null | undefined): SwipeMapping {
  let stored: Partial<Record<SwipeDirection, unknown>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') stored = parsed;
  } catch {
    // Corrupt value: use the defaults.
  }
  const pick = (d: SwipeDirection) =>
    SWIPE_ACTIONS.has(stored[d]) ? (stored[d] as SwipeAction) : DEFAULT_SWIPE_MAPPING[d];
  return { left: pick('left'), right: pick('right'), up: pick('up'), down: pick('down') };
}

/**
 * The swipe actions chosen in Settings › Swipe actions. Device-local (a touch habit, like card
 * text size): kept in `localStorage` and never synced as an event. Lives here, not in its own
 * module, so Study's initial bundle gains no extra chunk.
 */
export function readSwipeMapping(): SwipeMapping {
  try {
    return parseSwipeMapping(globalThis.localStorage?.getItem(SWIPE_MAPPING_KEY));
  } catch {
    return DEFAULT_SWIPE_MAPPING;
  }
}

export type SwipeIntent = Exclude<SwipeAction, 'none'> | null;

export type SwipeRatingIntent = Exclude<SwipeIntent, null | 'back'>;

export const SWIPE_RATING: Readonly<Record<SwipeRatingIntent, ReviewRating>> = {
  again: 1,
  hard: 2,
  good: 3,
  easy: 4,
};

export const SWIPE_INTENT_LABEL: Readonly<Record<Exclude<SwipeIntent, null>, string>> = {
  good: 'Good',
  again: 'Again',
  hard: 'Hard',
  easy: 'Easy',
  back: 'Back',
};

/**
 * What a swipe set to `action` does in this rating mode: `none` does nothing, and a rating the
 * mode has no button for counts as Good (Hard below 4 buttons, Easy with 2).
 */
export function swipeIntentFor(action: SwipeAction, ratingMode: RatingButtonMode): SwipeIntent {
  if (action === 'none') return null;
  if (action === 'hard' && ratingMode !== '4') return 'good';
  if (action === 'easy' && ratingMode === '2') return 'good';
  return action;
}

/**
 * Classify a pointer drag past the given thresholds (px) by the user's swipe mapping, or `null`.
 *
 * Default mapping: LEFT = Good (3), RIGHT = Back (undo previous card), DOWN = Again (1),
 * UP = Easy (4), or Good (3) when rating mode is `'2'`.
 */
export function classifySwipe(
  dx: number,
  dy: number,
  ratingMode: RatingButtonMode,
  minX: number,
  minY: number,
  mapping: SwipeMapping = DEFAULT_SWIPE_MAPPING,
): SwipeIntent {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX >= minX && absX > absY) {
    return swipeIntentFor(dx < 0 ? mapping.left : mapping.right, ratingMode);
  }
  if (absY >= minY && absY > absX) {
    return swipeIntentFor(dy > 0 ? mapping.down : mapping.up, ratingMode);
  }
  return null;
}

/**
 * Advance the reveal step so tapping (or Space/Enter) keeps flipping through the card without
 * a rating: `0 -> 1 -> ... -> totalSteps -> 0`, back to the front, and round again. A mode that
 * captures the front (typed, choice, …) wraps to `1` instead, so its answered front stays done.
 */
export function nextRevealStep(current: number, totalSteps: number, capturesFront = false): number {
  if (totalSteps <= 0) return 0;
  if (current < totalSteps) return current + 1;
  return capturesFront ? 1 : 0;
}

/** Subtle hint shown inside the card body for tap/Space reveal cycling. */
export function revealHint(
  isRevealed: boolean,
  isFullyRevealed: boolean,
  totalRevealSteps: number,
  capturesFront: boolean,
  answerSeen = false,
  turn = false,
): string | null {
  if (!isRevealed) {
    if (capturesFront) return null;
    return answerSeen ? 'Tap card or press Space to flip' : 'Tap card or press Space to reveal';
  }
  if (!isFullyRevealed) return turn ? 'Tap for the next side •••' : 'Tap for more •••';
  if (!capturesFront) return 'Tap to flip back';
  if (totalRevealSteps > 1) return 'Tap to return to answer';
  return null;
}

/**
 * Whether a vertical drag (`dy`) starting inside a scroll container should be treated as a
 * card swipe instead of scrolling the container.
 *
 * - Non-overflowing container: always allowed.
 * - Overflowing container: only when dragging outward from the top (`dy > 0` at top edge)
 *   or bottom (`dy < 0` at bottom edge).
 */
export function canVerticalSwipeFromScroll(
  dy: number,
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): boolean {
  if (scrollHeight <= clientHeight + 1) return true;
  if (dy > 0) return scrollTop <= 1;
  if (dy < 0) return scrollTop + clientHeight >= scrollHeight - 1;
  return false;
}

export type StudyKeyAction =
  | 'undo'
  | 'redo'
  | 'reveal'
  | 'furigana'
  | 'speak'
  | 'slow'
  | 'edit'
  | { readonly type: 'rate'; readonly rating: ReviewRating; readonly allowUnrevealed: boolean };

const LETTER_KEY_ACTIONS: Readonly<
  Record<string, 'furigana' | 'speak' | 'slow' | 'undo' | 'edit'>
> = {
  f: 'furigana',
  r: 'speak',
  s: 'slow',
  z: 'undo',
  e: 'edit',
};

/** Number-key rating shortcuts: [rating, minimum rating button count] (§5.1). */
const NUMBER_RATING_KEYS: Readonly<Record<string, readonly [ReviewRating, number]>> = {
  '1': [1, 0],
  '2': [3, 0],
  '3': [4, 3],
  '4': [2, 4],
};

function isButtonOrLink(target: EventTarget | null): boolean {
  if (typeof HTMLButtonElement !== 'undefined' && target instanceof HTMLButtonElement) return true;
  if (typeof HTMLAnchorElement !== 'undefined' && target instanceof HTMLAnchorElement) return true;
  return false;
}

const CONTROL_SELECTOR =
  'button,a[href],[role=button],[role=menuitem],[role=option],[role=tab],[role=switch],[role=checkbox],[role=radio]';

/**
 * A control that has keyboard (D-pad / Tab) focus owns the arrow keys, so they move focus instead
 * of rating (C3). A clicked button keeps focus without `:focus-visible` and leaves them to Study.
 */
function controlHasKeyboardFocus(target: EventTarget | null): boolean {
  const el = target as { matches?: (selector: string) => boolean } | null;
  if (typeof el?.matches !== 'function' || !el.matches(CONTROL_SELECTOR)) return false;
  try {
    return el.matches(':focus-visible');
  } catch {
    return true; // A WebView without `:focus-visible`: keep D-pad navigation working.
  }
}

/** Space / Enter cycle reveal steps, unless focus is on a button/link or interactive front. */
function confirmKeyAction(
  target: EventTarget | null,
  isRevealed: boolean,
  capturesFront: boolean,
): StudyKeyAction | undefined {
  if (isButtonOrLink(target)) return undefined;
  if (!isRevealed && capturesFront) return undefined;
  return 'reveal';
}

export interface StudyKeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** Key auto-repeat: never acted on, so holding a key can't rate unseen cards (C1). */
  repeat?: boolean;
  target: EventTarget | null;
}

/**
 * Desktop keyboard shortcuts (§5.1 & §5.2).
 *
 * Arrow keys match swipe gestures:
 * - `ArrowLeft` = Good (3)
 * - `ArrowDown` = Again (1)
 * - `ArrowUp` = Easy (4), or Good (3) in 2-button mode
 * - `ArrowRight` = Undo / previous card
 */
export function resolveStudyKeyAction(
  e: StudyKeyEventLike,
  isRevealed: boolean,
  capturesFront: boolean,
  ratingMode: RatingButtonMode,
): StudyKeyAction | undefined {
  if (e.repeat) return undefined;
  const key = e.key;
  if (e.ctrlKey || e.metaKey) {
    const lower = key.toLowerCase();
    if ((lower === 'z' && e.shiftKey) || (lower === 'y' && !e.shiftKey)) return 'redo';
    if (lower === 'z') return 'undo';
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  if (key === ' ' || key === 'Enter') return confirmKeyAction(e.target, isRevealed, capturesFront);

  const letter = LETTER_KEY_ACTIONS[key.toLowerCase()];
  if (letter !== undefined) return letter;

  // Arrow keys mirror swipe directions (and work on flip-style fronts too).
  if (key.startsWith('Arrow') && controlHasKeyboardFocus(e.target)) return undefined;
  if (key === 'ArrowRight') return 'undo';
  if (isRevealed || !capturesFront) {
    if (key === 'ArrowLeft') return { type: 'rate', rating: 3, allowUnrevealed: true };
    if (key === 'ArrowDown') return { type: 'rate', rating: 1, allowUnrevealed: true };
    if (key === 'ArrowUp') {
      return { type: 'rate', rating: ratingMode === '2' ? 3 : 4, allowUnrevealed: true };
    }
  }

  const num = isRevealed ? NUMBER_RATING_KEYS[key] : undefined;
  if (num && Number(ratingMode) >= num[1]) {
    return { type: 'rate', rating: num[0], allowUnrevealed: false };
  }
  return undefined;
}
