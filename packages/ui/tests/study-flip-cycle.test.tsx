// @vitest-environment happy-dom
// Study flips a card back and forth without limit: Space (or a tap) goes front -> answer -> front
// -> ..., and once the answer was shown the rating buttons stay while the front is back on screen.
// The "Show Answer" button is a per-device setting, and the Undo button is gone (Z / → / swipe
// right go back a card).
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { ShowAnswerButtonSetting } from '../src/study/ShowAnswerButtonSetting.tsx';
import { readShowAnswerButton, SHOW_ANSWER_BUTTON_KEY } from '../src/study/showAnswerButton.ts';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.removeItem(SHOW_ANSWER_BUTTON_KEY);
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

const revealed = (m: Mounted) => byTestId(m, 'study-card-body')?.dataset.revealed === 'true';

describe('Study flip cycle', () => {
  it('Space flips back to the front and round again, keeping the rating buttons', async () => {
    const m = await mountStudy();
    expect(revealed(m)).toBe(false);
    expect(byTestId(m, 'rating-bar')).toBeNull();

    await pressKey(' ');
    expect(revealed(m)).toBe(true);
    expect(byTestId(m, 'rating-bar')).not.toBeNull();

    // Keep pressing: the card comes back to its front (within a few reveal steps) ...
    let backToFront = false;
    for (let i = 0; i < 6 && !backToFront; i += 1) {
      await pressKey(' ');
      backToFront = !revealed(m);
    }
    expect(backToFront).toBe(true);
    expect(byTestId(m, 'card-reveal-hint')?.textContent).toBe('Tap card or press Space to flip');
    // ... with the rating buttons still there, and no "Show Answer" in their place.
    expect(byTestId(m, 'rating-bar')).not.toBeNull();
    expect(byTestId(m, 'reveal-button')).toBeNull();

    // And it flips again.
    await pressKey(' ');
    expect(revealed(m)).toBe(true);

    // A rating key still works from the front once the answer was seen.
    const before = m.app().undoStack.length;
    for (let i = 0; i < 6 && revealed(m); i += 1) await pressKey(' ');
    expect(revealed(m)).toBe(false);
    await pressKey('2');
    expect(m.app().undoStack).toHaveLength(before + 1);
  }, 30_000);

  it('has no Undo button; Edit sits in the top row and the counts below it', async () => {
    const m = await mountStudy();
    expect(m.container.querySelector('button[title^="Undo"]')).toBeNull();
    const edit = must(byTestId(m, 'study-edit'), 'the Edit button');
    const counts = must(byTestId(m, 'study-counts'), 'the counts');
    const deckSelect = must(m.container.querySelector('select[aria-label="Select deck to study"]'));
    // The select sits inside its fixed-label wrapper, in the same row as Edit.
    expect(edit.parentElement).toBe(deckSelect.parentElement?.parentElement);
    expect(counts.parentElement?.parentElement).toBe(edit.parentElement?.parentElement);
    expect(counts.parentElement).not.toBe(edit.parentElement);

    // Z still goes back a card.
    await click(must(byTestId(m, 'reveal-button')));
    await click(must(byTestId(m, 'rate-good')));
    const after = m.app().undoStack.length;
    await pressKey('z');
    expect(m.app().undoStack).toHaveLength(after - 1);
  }, 30_000);

  it('hides the Show Answer button when this device turned it off', async () => {
    localStorage.setItem(SHOW_ANSWER_BUTTON_KEY, '0');
    const m = await mountStudy();
    expect(byTestId(m, 'study-card-body')).not.toBeNull();
    expect(byTestId(m, 'reveal-button')).toBeNull();
    // Still there for screen readers, visually hidden.
    const hidden = must(byTestId(m, 'reveal-button-hidden'), 'the hidden reveal button');
    expect(hidden.className).toBe('sr-only');
    await click(hidden);
    expect(revealed(m)).toBe(true);
    expect(byTestId(m, 'rating-bar')).not.toBeNull();
  }, 30_000);

  it('flipping back to the front is announced as the front, not a new card', async () => {
    const m = await mountStudy();
    const announcer = () => byTestId(m, 'study-announcer')?.textContent?.trim();
    await pressKey(' ');
    for (let i = 0; i < 6 && revealed(m); i += 1) await pressKey(' ');
    expect(revealed(m)).toBe(false);
    await flush();
    expect(announcer()).toBe('Front shown.');
  }, 30_000);

  it('the Settings toggle saves the choice on this device', async () => {
    mounted = await mountWithApp(<ShowAnswerButtonSetting />, { initialEvents: [] });
    const toggle = must(byTestId<HTMLInputElement>(mounted, 'show-answer-button-toggle'));
    expect(toggle.checked).toBe(true); // happy-dom has a fine pointer: the PC default
    await click(toggle);
    expect(localStorage.getItem(SHOW_ANSWER_BUTTON_KEY)).toBe('0');
    expect(readShowAnswerButton()).toBe(false);
    await click(toggle);
    expect(localStorage.getItem(SHOW_ANSWER_BUTTON_KEY)).toBe('1');
  }, 30_000);
});
