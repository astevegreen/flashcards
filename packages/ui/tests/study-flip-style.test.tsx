// @vitest-environment happy-dom
// "Turn the card" in Study: each tap replaces the face (front -> side 2 alone -> everything ->
// front ...), the rating buttons appear after the first flip and stay, and the "Reveal more" bar,
// the hint and the screen reader follow the sides. "Add below" stays as it was.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { FlipStyleSetting } from '../src/study/FlipStyleSetting.tsx';
import { FLIP_STYLE_KEY, readFlipStyle } from '../src/study/revealSteps.ts';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.removeItem(FLIP_STYLE_KEY);
});

/** Study on the Korean sample deck: front `word`, then `hanja` + `meaning`, then `example`. */
async function mountKoreanStudy(): Promise<Mounted> {
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    initialEvents: sampleEvents(),
  });
  const m = mounted;
  const deck = must([...m.app().state.decks.values()].find((d) => d.language === 'ko'));
  await act(async () => m.app().setActiveDeckId(deck.id));
  await flush();
  return m;
}

const shown = (m: Mounted, id: string) => {
  const el = byTestId(m, id);
  return el !== null && el.closest('[hidden]') === null;
};
const announcer = (m: Mounted) => byTestId(m, 'study-announcer')?.textContent?.trim();

describe('Study › Turn the card', () => {
  it('side 2 replaces the front, the last flip shows everything, then round again', async () => {
    localStorage.setItem(FLIP_STYLE_KEY, 'turn');
    const m = await mountKoreanStudy();
    expect(shown(m, 'front-field-word')).toBe(true);
    expect(byTestId(m, 'card-back')).toBeNull();
    expect(byTestId(m, 'rating-bar')).toBeNull();

    // Side 2: only the first reveal step, no front, rating buttons already there.
    await pressKey(' ');
    await flush();
    expect(shown(m, 'front-field-word')).toBe(false);
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(byTestId(m, 'back-field-example')).toBeNull();
    expect(byTestId(m, 'rating-bar')).not.toBeNull();
    expect(byTestId(m, 'reveal-more-button')?.textContent).toBe('Next side (2/3) · Space');
    expect(byTestId(m, 'card-reveal-hint')?.textContent).toBe('Tap for the next side •••');
    expect(announcer(m)).toBe('Side 2 of 3.');

    // The last side: front and every step together, like "Add below" at full reveal.
    await pressKey(' ');
    await flush();
    expect(shown(m, 'front-field-word')).toBe(true);
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(shown(m, 'back-field-example')).toBe(true);
    expect(byTestId(m, 'card-extras-panel')).not.toBeNull();
    expect(byTestId(m, 'reveal-more-button')).toBeNull();
    expect(announcer(m)).toBe('Side 3 of 3, everything shown.');

    // And back to the front, rating buttons kept, and round again.
    await pressKey(' ');
    await flush();
    expect(shown(m, 'front-field-word')).toBe(true);
    expect(byTestId(m, 'card-back')).toBeNull();
    expect(byTestId(m, 'rating-bar')).not.toBeNull();
    await pressKey(' ');
    expect(shown(m, 'front-field-word')).toBe(false);
    expect(shown(m, 'back-field-meaning')).toBe(true);

    // Rating from a turned side moves on to a new card's front.
    const before = m.app().undoStack.length;
    await click(must(byTestId(m, 'rate-good')));
    await flush();
    expect(m.app().undoStack).toHaveLength(before + 1);
    expect(byTestId(m, 'card-back')).toBeNull();
  }, 30_000);

  it('Add below (the default) keeps the front and stacks the steps', async () => {
    const m = await mountKoreanStudy();
    await pressKey(' ');
    await flush();
    expect(shown(m, 'front-field-word')).toBe(true);
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(byTestId(m, 'reveal-more-button')?.textContent).toBe('Reveal more (1/2) · Space');
    expect(announcer(m)).toBe('Answer shown, step 1 of 2.');
    await pressKey(' ');
    expect(shown(m, 'back-field-example')).toBe(true);
  }, 30_000);

  it('the Settings control saves the choice on this device', async () => {
    mounted = await mountWithApp(<FlipStyleSetting />, { initialEvents: [] });
    const below = must(byTestId<HTMLInputElement>(mounted, 'flip-style-below'));
    const turn = must(byTestId<HTMLInputElement>(mounted, 'flip-style-turn'));
    expect(below.checked).toBe(true);
    await click(turn);
    expect(turn.checked).toBe(true);
    expect(readFlipStyle()).toBe('turn');
    await click(below);
    expect(localStorage.getItem(FLIP_STYLE_KEY)).toBeNull();
  }, 30_000);
});
