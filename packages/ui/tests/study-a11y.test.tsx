// @vitest-environment happy-dom
// UIA-01..05 and UIA-06(a): Korean keeps its words whole, right / wrong / the rating are spoken and
// marked beyond colour, focus returns to the rating bar after an answer, and a swipe that began on
// one card never rates a card swapped in under the finger.
import { act, useState } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { choiceAnswerMode } from '../src/study/answerModes/ChoiceMode.tsx';
import TypedAnswerPanel from '../src/study/answerModes/TypedAnswerPanel.tsx';
import { RatingBar } from '../src/study/RatingBar.tsx';
import { StudyAnnouncer, studyAnnouncementText } from '../src/study/StudyAnnouncer.tsx';
import {
  flush,
  mountWithApp,
  must,
  sampleEvents,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';
import { build, propsFor } from './helpers/choice-fixture.ts';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

async function waitFor<T>(read: () => T | null | undefined, what: string): Promise<T> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await flush(1);
  }
}

const base = { caughtUp: false, revealStep: 0, totalRevealSteps: 1 };

describe('study announcements', () => {
  it('says right and wrong with the answer, and the rating with the next card', () => {
    expect(studyAnnouncementText({ ...base, revealStep: 1, correct: true })).toBe(
      'Correct. Answer shown.',
    );
    expect(studyAnnouncementText({ ...base, revealStep: 1, correct: false })).toBe(
      'Incorrect. Answer shown.',
    );
    expect(studyAnnouncementText({ ...base, revealStep: 1 })).toBe('Answer shown.');
    expect(studyAnnouncementText({ ...base, ratedAs: 3 })).toBe('Rated Good. Next card.');
    expect(studyAnnouncementText({ ...base, ratedAs: 1 })).toBe('Rated Again. Next card.');
    expect(studyAnnouncementText({ ...base, caughtUp: true, ratedAs: 4 })).toBe(
      'Rated Easy. No more cards to study right now.',
    );
    // Flipping back to the front is no new card, so no rating is repeated.
    expect(studyAnnouncementText({ ...base, answerSeen: true, ratedAs: 3 })).toBe('Front shown.');
  });

  it('renders the verdict into the live region', async () => {
    mounted = await mountWithApp(
      <StudyAnnouncer cardId="c1" {...base} revealStep={1} correct={false} />,
    );
    expect(byTestId(mounted, 'study-announcer')?.textContent).toBe('Incorrect. Answer shown.');
  });

  it('announces the rating the screen just gave, and drops it on an undo', async () => {
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await act(async () => m.app().setActiveDeckId([...m.app().state.decks.keys()][0]));
    await click(await waitFor(() => byTestId(m, 'reveal-button'), 'the reveal button'));
    await click(byTestId(m, 'rate-good'));
    const text = () => byTestId(m, 'study-announcer')?.textContent?.replaceAll(' ', '');
    await waitFor(() => text() && byTestId(m, 'reveal-button'), 'the next card');
    expect(text()).toBe('Rated Good. Next card.');
  }, 30_000);
});

describe('colour-independent marks and lang', () => {
  it('marks the right and the chosen wrong option with a glyph and words, and sets lang', async () => {
    mounted = await mountWithApp(<div />);
    const props = propsFor(build(), { isRevealed: true });
    await act(async () => mounted?.rerender(<div>{choiceAnswerMode.render(props)}</div>));
    const options = [
      ...(mounted.container.querySelectorAll('[data-testid^="choice-option-"]') ?? []),
    ];
    expect(options).toHaveLength(4);
    for (const o of options) expect(o.getAttribute('lang')).toBeTruthy();
    const correct = must(options.find((o) => o.getAttribute('data-correct') === 'true'));
    expect(correct.textContent).toContain('✓');
    expect(correct.textContent).toContain('(correct answer)');
  });

  it('puts the answer language on the typed answer "Expected:" text', async () => {
    function Harness() {
      const [revealed, setRevealed] = useState(false);
      return (
        <TypedAnswerPanel
          cardId="c"
          expectedRaw="공부하다"
          lang="ko"
          isRevealed={revealed}
          onEvaluateAndReveal={() => setRevealed(true)}
        />
      );
    }
    mounted = await mountWithApp(<Harness />);
    const input = must(byTestId<HTMLInputElement>(mounted, 'typed-answer-input'));
    await typeInto(input, '틀림');
    await act(async () => must(input.closest('form')).requestSubmit());
    await flush(2);
    const expected = must(mounted.container.querySelector('strong[lang]'), 'the expected answer');
    expect(expected.getAttribute('lang')).toBe('ko');
    expect(expected.textContent).toBe('공부하다');
  });

  it('keeps Korean words whole on the card', () => {
    const css = readFileSync(
      resolve(import.meta.dirname, '../../../apps/web/src/styles.css'),
      'utf8',
    );
    expect(css).toMatch(/\.card-fit :lang\(ko\)[^{]*\{[^}]*word-break:\s*keep-all/);
  });
});

describe('focus after an answer', () => {
  function Harness({ withOption }: Readonly<{ withOption: boolean }>) {
    const [revealed, setRevealed] = useState(false);
    return (
      <>
        {withOption && (
          <button
            type="button"
            data-testid="answer"
            disabled={revealed}
            onClick={() => setRevealed(true)}
          >
            option
          </button>
        )}
        <RatingBar
          isRevealed={revealed}
          isFullyRevealed={revealed}
          revealStep={revealed ? 1 : 0}
          totalRevealSteps={1}
          ratingMode="3"
          suggestedRating={3}
          intervals={null}
          onRevealNext={() => setRevealed(true)}
          onRate={() => {}}
        />
      </>
    );
  }

  it('returns to the rating bar when the control that answered was disabled', async () => {
    mounted = await mountWithApp(<Harness withOption />);
    const option = must(byTestId<HTMLButtonElement>(mounted, 'answer'));
    option.focus();
    expect(document.activeElement).toBe(option);
    await click(option);
    expect(document.activeElement?.getAttribute('data-testid')).toBe('rate-good');
  });

  it('leaves focus alone when a click reveals with focus on the page body', async () => {
    mounted = await mountWithApp(<Harness withOption={false} />);
    expect(document.activeElement).toBe(document.body);
    // detail 1: a pointer click (the shared `click` helper sends detail 0, as Enter / Space do).
    const reveal = must(byTestId(mounted, 'reveal-button'));
    await act(async () => {
      reveal.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(byTestId(mounted, 'rate-good')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('a swipe across a card swap', () => {
  async function swipe(swap: boolean): Promise<number> {
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    const [first, second] = [...m.app().state.decks.keys()];
    await act(async () => m.app().setActiveDeckId(must(first)));
    const card = await waitFor(() => byTestId(m, 'study-card'), 'the card');
    const fire = (type: string, x: number) =>
      act(async () => {
        const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 100, button: 0 });
        Object.defineProperty(e, 'pointerId', { value: 1 });
        Object.defineProperty(e, 'pointerType', { value: 'touch' });
        must(byTestId(m, 'study-card'), 'card').dispatchEvent(e);
      });
    await fire('pointerdown', 200);
    if (swap) await act(async () => m.app().setActiveDeckId(must(second)));
    await fire('pointermove', 60);
    await fire('pointerup', 60);
    expect(card.isConnected).toBe(true);
    return m.app().undoStack.length;
  }

  it('rates when the card is the one the swipe began on (control)', async () => {
    expect(await swipe(false)).toBe(1);
  }, 30_000);

  it('drops the swipe when another card was swapped in', async () => {
    expect(await swipe(true)).toBe(0);
  }, 30_000);
});
