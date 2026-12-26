import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CaughtUpPanel, type CaughtUpPanelProps } from '../src/study/CaughtUpPanel.tsx';

const noop = () => undefined;

function message(props: Partial<CaughtUpPanelProps>): string {
  const html = renderToStaticMarkup(
    createElement(CaughtUpPanel, {
      nextLearningDueAt: undefined,
      nowMs: 0,
      studyFilter: undefined,
      buriedCount: 0,
      canStudyAll: false,
      onStudyAll: noop,
      onStudyMore: noop,
      onOpenLibrary: noop,
      ...props,
    }),
  );
  return (/<p[^>]*>(.*?)<\/p>/.exec(html)?.[1] ?? '').replaceAll('&#x27;', "'");
}

const session = (reviewed: number) => ({ reviewed, remembered: reviewed, totalDurationMs: 1000 });

describe('the line under "All caught up"', () => {
  it('says in plain words why cards wait for tomorrow', () => {
    expect(message({ buriedCount: 1 })).toBe(
      "1 note has another card waiting for tomorrow, so today's answers don't give it away.",
    );
    expect(message({ buriedCount: 3 })).toMatch(/^3 notes have another card waiting for tomorrow/);
  });

  it('still says well done after a session that leaves cards for tomorrow', () => {
    expect(message({ buriedCount: 3, sessionSummary: session(5) })).toMatch(
      /^Nice work\. 3 notes have another card/,
    );
    expect(message({ sessionSummary: session(5) })).toMatch(/^Nice work/);
  });
});
