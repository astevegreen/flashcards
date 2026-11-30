// @vitest-environment happy-dom
// #162 leftover: ClozeMode and DrawMode drop their per-card state (the typed / tap override, the
// handwriting lookup pick) in the render that sees a new card. StudyScreen remounts the answer
// view per card today (its LazyErrorBoundary is keyed on the card and the showing), so these
// drive the view directly, the way a caller that re-renders it with a new card would.
import { BUILTIN_NOTE_TYPE_IDS } from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clozeAnswerMode } from '../src/study/answerModes/ClozeMode.tsx';
import { drawAnswerMode } from '../src/study/answerModes/DrawMode.tsx';
import { cardOf, deckState, drawLookupFixture, viewProps } from './helpers/answer-view.tsx';
import { mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

// The real lookup panel needs a handwriting recognizer; this one picks a candidate on a click.
vi.mock('../src/drawing/DrawLookupPanel.tsx', async () => ({
  DrawLookupPanel: (await import('./helpers/answer-view.tsx')).StubDrawLookupPanel,
}));

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('ClozeMode', () => {
  const LAYOUT = 'layout:cloze:recognition';

  it('goes back to the layout’s tap / typed choice when handed a new card', async () => {
    const state = deckState(BUILTIN_NOTE_TYPE_IDS.CLOZE, 'ko', [
      { text: '{{c1::사과}}를 먹어요', meaning: 'I eat an apple' },
      { text: '{{c1::바나나}}를 먹어요', meaning: 'I eat a banana' },
    ]);
    const show = (key: string) =>
      clozeAnswerMode.render(viewProps(state, cardOf(state, key, LAYOUT), LAYOUT));
    mounted = await mountWithApp(show('n0'));
    const m = mounted;
    const toggle = () => must(byTestId(m, 'cloze-toggle-typed'), 'the typed toggle').textContent;
    expect(toggle()).toBe('Type Blank Answer');
    await click(byTestId(m, 'cloze-toggle-typed'));
    expect(toggle()).toBe('Switch to Flip Cloze');

    await m.rerender(show('n1'));
    expect(toggle()).toBe('Type Blank Answer');
  });
});

describe('DrawMode', () => {
  it('drops the lookup pick when handed a new card', async () => {
    const props = drawLookupFixture();
    const evaluations: unknown[] = [];
    const show = (key: string) =>
      drawAnswerMode.render(props(key, { onEvaluateAndReveal: (e) => evaluations.push(e) }));
    mounted = await mountWithApp(show('n0'));
    const m = mounted;
    const revealLabel = () => must(byTestId(m, 'stub-reveal'), 'the reveal button').textContent;
    expect(revealLabel()).toBe('Reveal Answer');
    await click(byTestId(m, 'stub-pick'));
    expect(revealLabel()).toBe('Reveal (picked 日)');

    await m.rerender(show('n1'));
    expect(revealLabel()).toBe('Reveal Answer');
    // The old pick is not graded against the new card either.
    await click(byTestId(m, 'stub-reveal'));
    expect(evaluations).toEqual([{ correct: false, suggestedRating: 1 }]);
  });
});
