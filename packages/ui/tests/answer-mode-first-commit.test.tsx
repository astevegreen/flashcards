// @vitest-environment happy-dom
// #162 leftover: ClozeMode and DrawMode reset their per-card state while rendering, not in an
// effect. `answer-mode-card-reset.test.tsx` reads the view after effects have run, so it passes
// either way; these look at the first commit for the new card, and at the lookup candidates.
import { BUILTIN_NOTE_TYPE_IDS } from '@flash/core';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clozeAnswerMode } from '../src/study/answerModes/ClozeMode.tsx';
import { drawAnswerMode } from '../src/study/answerModes/DrawMode.tsx';
import type { AnswerEvaluation } from '../src/study/answerModes/types.ts';
import { cardOf, deckState, drawLookupFixture, viewProps } from './helpers/answer-view.tsx';
import { mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/drawing/DrawLookupPanel.tsx', async () => ({
  DrawLookupPanel: (await import('./helpers/answer-view.tsx')).StubDrawLookupPanel,
}));

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

/** Records the markup of its children at each commit it renders in, before passive effects. */
function Commits({
  children,
  record,
}: Readonly<{ children: ReactNode; record: (html: string) => void }>) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    record(ref.current?.innerHTML ?? '');
  });
  return <div ref={ref}>{children}</div>;
}

describe('ClozeMode', () => {
  it('never commits a new card with the old typed override', async () => {
    const LAYOUT = 'layout:cloze:recognition';
    const state = deckState(BUILTIN_NOTE_TYPE_IDS.CLOZE, 'ko', [
      { text: '{{c1::사과}}를 먹어요', meaning: 'I eat an apple' },
      { text: '{{c1::바나나}}를 먹어요', meaning: 'I eat a banana' },
    ]);
    const seen: string[] = [];
    const show = (key: string) => (
      <Commits record={(html) => seen.push(html)}>
        {clozeAnswerMode.render(viewProps(state, cardOf(state, key, LAYOUT), LAYOUT))}
      </Commits>
    );
    mounted = await mountWithApp(show('n0'));
    await click(byTestId(mounted, 'cloze-toggle-typed'));
    expect(mounted.container.innerHTML).toContain('Switch to Flip Cloze');

    seen.length = 0;
    await mounted.rerender(show('n1'));
    expect(seen.length).toBeGreaterThan(0);
    for (const html of seen) expect(html).toContain('Type Blank Answer');
  });
});

describe('DrawMode', () => {
  it('never commits a new card with the old lookup pick', async () => {
    const props = drawLookupFixture();
    const seen: string[] = [];
    const show = (key: string) => (
      <Commits record={(html) => seen.push(html)}>{drawAnswerMode.render(props(key))}</Commits>
    );
    mounted = await mountWithApp(show('n0'));
    await click(byTestId(mounted, 'stub-pick'));
    expect(mounted.container.innerHTML).toContain('Reveal (picked 日)');

    seen.length = 0;
    await mounted.rerender(show('n1'));
    expect(seen.length).toBeGreaterThan(0);
    for (const html of seen) expect(html).toContain('Reveal Answer');
  });

  it('does not grade a new card against the old lookup candidates', async () => {
    const props = drawLookupFixture();
    const grades: boolean[] = [];
    const onEvaluateAndReveal = (e: AnswerEvaluation) => grades.push(e.correct);
    const show = (key: string) => drawAnswerMode.render(props(key, { onEvaluateAndReveal }));
    mounted = await mountWithApp(show('n0'));
    const m = mounted;
    const reveal = () => click(must(byTestId(m, 'stub-reveal'), 'the reveal button'));
    await click(byTestId(m, 'stub-candidates'));
    await reveal();

    // The next card starts with the same character, so a kept candidate would pass it.
    await m.rerender(show('n1'));
    await reveal();
    expect(grades).toEqual([true, false]);
  });
});
