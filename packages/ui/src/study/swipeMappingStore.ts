import {
  DEFAULT_SWIPE_MAPPING,
  SWIPE_MAPPING_KEY,
  type SwipeAction,
  type SwipeDirection,
  type SwipeMapping,
} from './studyGestures.ts';

/** Settings-only swipe-mapping helpers, kept out of `studyGestures.ts` so Study's bundle skips them. */

export const SWIPE_DIRECTIONS: readonly {
  value: SwipeDirection;
  arrow: string;
  label: string;
}[] = [
  { value: 'left', arrow: '←', label: 'Swipe left' },
  { value: 'right', arrow: '→', label: 'Swipe right' },
  { value: 'up', arrow: '↑', label: 'Swipe up' },
  { value: 'down', arrow: '↓', label: 'Swipe down' },
];

export const SWIPE_ACTION_CHOICES: readonly { value: SwipeAction; label: string }[] = [
  { value: 'again', label: 'Again' },
  { value: 'hard', label: 'Hard' },
  { value: 'good', label: 'Good' },
  { value: 'easy', label: 'Easy' },
  { value: 'back', label: 'Go back a card' },
  { value: 'none', label: 'Nothing' },
];

export function isDefaultSwipeMapping(mapping: SwipeMapping): boolean {
  return SWIPE_DIRECTIONS.every(({ value }) => mapping[value] === DEFAULT_SWIPE_MAPPING[value]);
}

export function storeSwipeMapping(mapping: SwipeMapping): void {
  try {
    if (isDefaultSwipeMapping(mapping)) globalThis.localStorage?.removeItem(SWIPE_MAPPING_KEY);
    else globalThis.localStorage?.setItem(SWIPE_MAPPING_KEY, JSON.stringify(mapping));
  } catch {
    // Storage blocked (private mode): Study keeps using the defaults.
  }
}

/** Forget the custom swipe actions on this device and return the defaults. */
export function resetSwipeMapping(): SwipeMapping {
  storeSwipeMapping(DEFAULT_SWIPE_MAPPING);
  return DEFAULT_SWIPE_MAPPING;
}
