// @vitest-environment happy-dom
// Settings › Hide rating buttons (per device, off by default): after the reveal a swipe hint
// replaces Again / Good / Easy, the number keys still rate, and "Show ratings" brings the buttons
// back for that card. A mapping where no swipe rates keeps the buttons.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { HideRatingButtonsSetting } from '../src/study/HideRatingButtonsSetting.tsx';
import { HIDE_RATING_BUTTONS_KEY, readHideRatingButtons } from '../src/study/hideRatingButtons.ts';
import { SWIPE_MAPPING_KEY } from '../src/study/studyGestures.ts';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.removeItem(HIDE_RATING_BUTTONS_KEY);
  localStorage.removeItem(SWIPE_MAPPING_KEY);
});

async function mountStudy(): Promise<Mounted> {
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    initialEvents: sampleEvents(),
  });
  const m = mounted;
  await act(async () => m.app().setActiveDeckId([...m.app().state.decks.keys()][0]));
  await flush();
  return m;
}

/** Reveals the card and waits for the lazily loaded hint. */
async function reveal(m: Mounted): Promise<void> {
  await pressKey(' ');
  for (let i = 0; i < 20 && !byTestId(m, 'rating-swipe-hint') && localHidden(); i += 1) {
    await flush();
  }
}

const localHidden = () => localStorage.getItem(HIDE_RATING_BUTTONS_KEY) === '1';
const toolbarShown = (m: Mounted) => byTestId(m, 'rating-bar')?.hidden === false;
const reviewCount = (m: Mounted) =>
  [...m.app().state.reviewsByCard.values()].reduce((n, list) => n + list.length, 0);

describe('Hide rating buttons', () => {
  it('is off by default, and the Settings toggle saves it on this device', async () => {
    expect(readHideRatingButtons()).toBe(false);
    mounted = await mountWithApp(<HideRatingButtonsSetting />, { initialEvents: [] });
    const toggle = must(byTestId<HTMLInputElement>(mounted, 'hide-rating-buttons-toggle'));
    expect(toggle.checked).toBe(false);
    await click(toggle);
    expect(localStorage.getItem(HIDE_RATING_BUTTONS_KEY)).toBe('1');
    expect(readHideRatingButtons()).toBe(true);
    await click(toggle);
    expect(localStorage.getItem(HIDE_RATING_BUTTONS_KEY)).toBeNull();
    expect(readHideRatingButtons()).toBe(false);
  }, 30_000);

  it('shows the swipe hint instead of the buttons; keys rate and "Show ratings" brings them back', async () => {
    localStorage.setItem(HIDE_RATING_BUTTONS_KEY, '1');
    const m = await mountStudy();
    await reveal(m);
    expect(byTestId(m, 'rating-swipe-hint')?.textContent).toContain(
      'Swipe ← Good · ↓ Again · ↑ Easy · → Back',
    );
    expect(toolbarShown(m)).toBe(false);

    const before = reviewCount(m);
    await pressKey('2');
    await flush();
    expect(reviewCount(m)).toBe(before + 1);

    await reveal(m);
    await click(byTestId(m, 'show-ratings'));
    expect(byTestId(m, 'rating-swipe-hint')).toBeNull();
    expect(toolbarShown(m)).toBe(true);
    await click(byTestId(m, 'rate-good'));
    await flush();
    expect(reviewCount(m)).toBe(before + 2);

    // The next card starts with the buttons hidden again.
    await reveal(m);
    expect(byTestId(m, 'rating-swipe-hint')).not.toBeNull();
    expect(toolbarShown(m)).toBe(false);
  }, 30_000);

  it('keeps the buttons when no swipe rates', async () => {
    localStorage.setItem(HIDE_RATING_BUTTONS_KEY, '1');
    localStorage.setItem(
      SWIPE_MAPPING_KEY,
      JSON.stringify({ left: 'back', right: 'none', up: 'none', down: 'none' }),
    );
    const m = await mountStudy();
    await pressKey(' ');
    await flush();
    expect(byTestId(m, 'rating-swipe-hint')).toBeNull();
    expect(toolbarShown(m)).toBe(true);
  }, 30_000);
});
