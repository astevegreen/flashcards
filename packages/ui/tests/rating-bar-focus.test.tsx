// @vitest-environment happy-dom
// Settings › Hide rating buttons: keyboard focus never falls into the hidden rating toolbar. It
// lands on a visible control ("Show ratings") after a keyboard reveal, after flipping back to
// the front (revealStep 0), on ArrowDown from "Reveal more", and once the lazy hint has loaded.
import { act, lazy, Suspense, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { RatingBar, type RatingBarProps } from '../src/study/RatingBar.tsx';
import { RatingSwipeHint } from '../src/study/SwipeGuideBanner.tsx';
import { DEFAULT_SWIPE_MAPPING } from '../src/study/studyGestures.ts';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

type Step = Pick<RatingBarProps, 'isRevealed' | 'isFullyRevealed' | 'revealStep'>;

const hint = (): ReactNode => (
  <RatingSwipeHint mapping={DEFAULT_SWIPE_MAPPING} ratingMode="3" onShowRatings={() => {}} />
);

/** A RatingBar that moves to the next step on each "reveal" press; ratings hidden throughout. */
function Harness({
  steps,
  ratingsHint,
}: Readonly<{ steps: readonly Step[]; ratingsHint: (step: Step) => ReactNode }>) {
  const [at, setAt] = useState(0);
  const step = must(steps[Math.min(at, steps.length - 1)]);
  return (
    <RatingBar
      {...step}
      totalRevealSteps={2}
      ratingMode="3"
      suggestedRating={undefined}
      intervals={null}
      ratingsHint={step.isRevealed ? ratingsHint(step) : undefined}
      onRevealNext={() => setAt((n) => n + 1)}
      onRate={() => {}}
    />
  );
}

/** Focuses `id` and presses Enter on it: a click with `detail` 0, as the browser sends. */
async function keyboardPress(m: Mounted, id: string): Promise<void> {
  const el = must(byTestId<HTMLButtonElement>(m, id), id);
  el.focus();
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
  });
}

const focusedTestId = () => document.activeElement?.getAttribute('data-testid');

describe('RatingBar focus with the rating buttons hidden', () => {
  it('lands on "Show ratings" after a keyboard reveal', async () => {
    mounted = await mountWithApp(
      <Harness
        steps={[
          { isRevealed: false, isFullyRevealed: false, revealStep: 0 },
          { isRevealed: true, isFullyRevealed: true, revealStep: 2 },
        ]}
        ratingsHint={() => hint()}
      />,
      { initialEvents: [] },
    );
    await keyboardPress(mounted, 'reveal-button');
    expect(focusedTestId()).toBe('show-ratings');
  });

  it('lands on "Show ratings" after flipping back to the front (revealStep 0)', async () => {
    mounted = await mountWithApp(
      <Harness
        steps={[
          { isRevealed: true, isFullyRevealed: false, revealStep: 1 },
          { isRevealed: true, isFullyRevealed: false, revealStep: 0 },
        ]}
        ratingsHint={() => hint()}
      />,
      { initialEvents: [] },
    );
    await keyboardPress(mounted, 'reveal-more-button');
    expect(byTestId(mounted, 'reveal-more-button')).toBeNull();
    expect(focusedTestId()).toBe('show-ratings');
  });

  it('moves ArrowDown from "Reveal more" to "Show ratings", not into the hidden toolbar', async () => {
    mounted = await mountWithApp(
      <Harness
        steps={[{ isRevealed: true, isFullyRevealed: false, revealStep: 1 }]}
        ratingsHint={() => hint()}
      />,
      { initialEvents: [] },
    );
    const more = must(byTestId<HTMLButtonElement>(mounted, 'reveal-more-button'));
    more.focus();
    await act(async () => {
      more.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(focusedTestId()).toBe('show-ratings');
  });

  it('parks focus on the bar while the hint loads, then hands it to "Show ratings"', async () => {
    let load: (() => void) | undefined;
    const LazyHint = lazy(
      () =>
        new Promise<{ default: () => ReactNode }>((resolve) => {
          load = () => resolve({ default: () => hint() });
        }),
    );
    mounted = await mountWithApp(
      <Harness
        steps={[
          { isRevealed: false, isFullyRevealed: false, revealStep: 0 },
          { isRevealed: true, isFullyRevealed: true, revealStep: 2 },
        ]}
        ratingsHint={() => (
          <Suspense fallback={null}>
            <LazyHint />
          </Suspense>
        )}
      />,
      { initialEvents: [] },
    );
    await keyboardPress(mounted, 'reveal-button');
    // No toolbar to fall into: focus waits on the bar (the component's root) for the hint.
    expect(byTestId(mounted, 'rating-bar')).toBeNull();
    expect(document.activeElement).toBe(mounted.container.firstElementChild);

    must(load, 'the lazy hint to start loading')();
    await flush();
    expect(focusedTestId()).toBe('show-ratings');
  });

  it('still takes focus from the bar when the hint is wrapped in more elements', async () => {
    let load: (() => void) | undefined;
    const LazyHint = lazy(
      () =>
        new Promise<{ default: () => ReactNode }>((resolve) => {
          load = () =>
            resolve({
              default: () => (
                <div>
                  <section>{hint()}</section>
                </div>
              ),
            });
        }),
    );
    mounted = await mountWithApp(
      <Harness
        steps={[
          { isRevealed: false, isFullyRevealed: false, revealStep: 0 },
          { isRevealed: true, isFullyRevealed: true, revealStep: 2 },
        ]}
        ratingsHint={() => (
          <Suspense fallback={null}>
            <LazyHint />
          </Suspense>
        )}
      />,
      { initialEvents: [] },
    );
    await keyboardPress(mounted, 'reveal-button');
    expect(document.activeElement).toBe(mounted.container.firstElementChild);

    must(load, 'the lazy hint to start loading')();
    await flush();
    expect(focusedTestId()).toBe('show-ratings');
  });

  it('leaves focus alone when it is not parked on the bar', async () => {
    mounted = await mountWithApp(
      <Harness
        steps={[{ isRevealed: true, isFullyRevealed: true, revealStep: 2 }]}
        ratingsHint={() => hint()}
      />,
      { initialEvents: [] },
    );
    expect(document.activeElement).toBe(document.body);
  });
});
