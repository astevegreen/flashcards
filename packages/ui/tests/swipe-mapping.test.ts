import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifySwipe,
  DEFAULT_SWIPE_MAPPING,
  parseSwipeMapping,
  readSwipeMapping,
  SWIPE_MAPPING_KEY,
  swipeIntentFor,
  type SwipeMapping,
} from '../src/study/studyGestures.ts';
import { hasRatingSwipe } from '../src/study/hideRatingButtons.ts';
import { ratingSwipeHint, swipeGuideItems } from '../src/study/SwipeGuideBanner.tsx';
import {
  isDefaultSwipeMapping,
  resetSwipeMapping,
  storeSwipeMapping,
} from '../src/study/swipeMappingStore.ts';

function stubStorage(): Map<string, string> {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  });
  return data;
}

afterEach(() => vi.unstubAllGlobals());

const LEFT = [-90, 0] as const;
const RIGHT = [90, 0] as const;
const UP = [0, -95] as const;
const DOWN = [0, 95] as const;

describe('swipe mapping defaults', () => {
  it('is left = Good, right = Back, up = Easy, down = Again', () => {
    expect(DEFAULT_SWIPE_MAPPING).toEqual({
      left: 'good',
      right: 'back',
      up: 'easy',
      down: 'again',
    });
  });

  it('reads the defaults when nothing is stored, storage is blocked, or the value is corrupt', () => {
    stubStorage();
    expect(readSwipeMapping()).toEqual(DEFAULT_SWIPE_MAPPING);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
    });
    expect(readSwipeMapping()).toEqual(DEFAULT_SWIPE_MAPPING);
    expect(parseSwipeMapping('{not json')).toEqual(DEFAULT_SWIPE_MAPPING);
    expect(parseSwipeMapping('"good"')).toEqual(DEFAULT_SWIPE_MAPPING);
    expect(parseSwipeMapping(null)).toEqual(DEFAULT_SWIPE_MAPPING);
  });

  it('keeps each valid direction and falls back per direction for unknown values', () => {
    expect(parseSwipeMapping(JSON.stringify({ left: 'again', up: 'fly', down: 7 }))).toEqual({
      left: 'again',
      right: 'back',
      up: 'easy',
      down: 'again',
    });
  });

  it('classifies swipes exactly as before when no mapping is given', () => {
    expect(classifySwipe(...LEFT, '3', 72, 80)).toBe('good');
    expect(classifySwipe(...RIGHT, '3', 72, 80)).toBe('back');
    expect(classifySwipe(...UP, '3', 72, 80)).toBe('easy');
    expect(classifySwipe(...DOWN, '3', 72, 80)).toBe('again');
    expect(classifySwipe(...UP, '2', 72, 80)).toBe('good');
  });
});

describe('custom swipe mapping', () => {
  const custom: SwipeMapping = { left: 'back', right: 'good', up: 'hard', down: 'none' };

  it('classifies each direction by the chosen action', () => {
    expect(classifySwipe(...LEFT, '4', 72, 80, custom)).toBe('back');
    expect(classifySwipe(...RIGHT, '4', 72, 80, custom)).toBe('good');
    expect(classifySwipe(...UP, '4', 72, 80, custom)).toBe('hard');
  });

  it('Nothing makes the swipe do nothing', () => {
    expect(classifySwipe(...DOWN, '4', 72, 80, custom)).toBeNull();
    expect(swipeIntentFor('none', '3')).toBeNull();
  });

  it('allows the same action on two directions', () => {
    const twice: SwipeMapping = { ...DEFAULT_SWIPE_MAPPING, up: 'again' };
    expect(classifySwipe(...UP, '3', 72, 80, twice)).toBe('again');
    expect(classifySwipe(...DOWN, '3', 72, 80, twice)).toBe('again');
  });

  it('counts a rating the mode has no button for as Good', () => {
    expect(swipeIntentFor('hard', '4')).toBe('hard');
    expect(swipeIntentFor('hard', '3')).toBe('good');
    expect(swipeIntentFor('hard', '2')).toBe('good');
    expect(swipeIntentFor('easy', '3')).toBe('easy');
    expect(swipeIntentFor('easy', '2')).toBe('good');
    expect(swipeIntentFor('back', '2')).toBe('back');
  });

  it('still needs the drag to pass the threshold on its main axis', () => {
    expect(classifySwipe(-50, 10, '4', 72, 80, custom)).toBeNull();
  });
});

describe('swipe guide hint', () => {
  it('shows the default mapping in left, down, up, right order', () => {
    expect(swipeGuideItems(DEFAULT_SWIPE_MAPPING, '3')).toEqual([
      '← Good',
      '↓ Again',
      '↑ Easy',
      '→ Back',
    ]);
    expect(swipeGuideItems(DEFAULT_SWIPE_MAPPING, '2')).toContain('↑ Good');
  });

  it("shows the user's mapping and leaves out directions set to Nothing", () => {
    const custom: SwipeMapping = { left: 'again', right: 'none', up: 'hard', down: 'back' };
    expect(swipeGuideItems(custom, '4')).toEqual(['← Again', '↓ Back', '↑ Hard']);
    expect(swipeGuideItems({ left: 'none', right: 'none', up: 'none', down: 'none' }, '3')).toEqual(
      [],
    );
  });

  it('builds the line that replaces hidden rating buttons', () => {
    expect(ratingSwipeHint(DEFAULT_SWIPE_MAPPING, '3')).toBe(
      'Swipe ← Good · ↓ Again · ↑ Easy · → Back',
    );
    expect(ratingSwipeHint({ left: 'again', right: 'good', up: 'none', down: 'none' }, '3')).toBe(
      'Swipe ← Again · → Good',
    );
  });

  it('keeps the buttons when no swipe rates (only Back / Nothing)', () => {
    const onlyBack: SwipeMapping = { left: 'back', right: 'none', up: 'none', down: 'none' };
    expect(hasRatingSwipe(onlyBack)).toBe(false);
    expect(hasRatingSwipe({ ...onlyBack, left: 'none' })).toBe(false);
    expect(hasRatingSwipe({ ...onlyBack, up: 'hard' })).toBe(true);
    expect(hasRatingSwipe(DEFAULT_SWIPE_MAPPING)).toBe(true);
  });
});

describe('storing and resetting', () => {
  it('stores a custom mapping on this device and reads it back', () => {
    const data = stubStorage();
    const custom: SwipeMapping = { ...DEFAULT_SWIPE_MAPPING, right: 'none' };
    storeSwipeMapping(custom);
    expect(data.has(SWIPE_MAPPING_KEY)).toBe(true);
    expect(readSwipeMapping()).toEqual(custom);
    expect(isDefaultSwipeMapping(custom)).toBe(false);
  });

  it('reset forgets the custom mapping and returns the defaults', () => {
    const data = stubStorage();
    storeSwipeMapping({ left: 'again', right: 'good', up: 'none', down: 'easy' });
    expect(resetSwipeMapping()).toEqual(DEFAULT_SWIPE_MAPPING);
    expect(data.has(SWIPE_MAPPING_KEY)).toBe(false);
    expect(readSwipeMapping()).toEqual(DEFAULT_SWIPE_MAPPING);
    expect(isDefaultSwipeMapping(readSwipeMapping())).toBe(true);
  });

  it('storing the defaults leaves nothing behind, and blocked storage does not throw', () => {
    const data = stubStorage();
    storeSwipeMapping({ ...DEFAULT_SWIPE_MAPPING });
    expect(data.size).toBe(0);
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('quota');
      },
    });
    expect(() => storeSwipeMapping({ ...DEFAULT_SWIPE_MAPPING, up: 'none' })).not.toThrow();
    expect(resetSwipeMapping()).toEqual(DEFAULT_SWIPE_MAPPING);
  });
});
