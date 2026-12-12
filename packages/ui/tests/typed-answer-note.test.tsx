// @vitest-environment happy-dom
// LE-02: a Korean answer right but for its spacing is marked correct, suggests Good, and says the
// spacing differs.
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TypedAnswerPanel from '../src/study/answerModes/TypedAnswerPanel.tsx';
import type { AnswerEvaluation } from '../src/study/answerModes/types.ts';
import { flush, mountWithApp, must, typeInto, type Mounted } from './helpers/app-harness.tsx';
import { resetLaunchCheck } from './helpers/launch-check.ts';
import { byTestId, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
});

function Harness({
  expected,
  onEvaluate,
}: Readonly<{ expected: string; onEvaluate: (e: AnswerEvaluation) => void }>) {
  const [revealed, setRevealed] = useState(false);
  return (
    <TypedAnswerPanel
      cardId="card-1"
      expectedRaw={expected}
      lang="ko"
      isRevealed={revealed}
      onEvaluateAndReveal={(evaluation) => {
        onEvaluate(evaluation);
        setRevealed(true);
      }}
    />
  );
}

async function answer(expected: string, typed: string) {
  const evaluations: AnswerEvaluation[] = [];
  mounted = await mountWithApp(
    <Harness expected={expected} onEvaluate={(e) => evaluations.push(e)} />,
  );
  const m = mounted;
  const input = must(byTestId<HTMLInputElement>(m, 'typed-answer-input'), 'the input');
  await typeInto(input, typed);
  await act(async () => {
    must(input.closest('form'), 'the form').requestSubmit();
  });
  await flush(2);
  return { m, evaluation: must(evaluations[0], 'the evaluation') };
}

describe('typed answer spacing note', () => {
  it('marks a spacing-only difference correct and shows the note', async () => {
    const { m, evaluation } = await answer('공부하다', '공부 하다');
    expect(evaluation).toMatchObject({ correct: true, suggestedRating: 3 });
    expect(must(byTestId(m, 'typed-answer-feedback'), 'feedback').textContent).toContain('Good');
    expect(must(byTestId(m, 'typed-answer-note'), 'the note').textContent).toContain(
      'Spacing differs',
    );
  });

  it('shows no note on an exact answer', async () => {
    const { m, evaluation } = await answer('공부하다', '공부하다');
    expect(evaluation.correct).toBe(true);
    expect(byTestId(m, 'typed-answer-note')).toBeNull();
  });
});
