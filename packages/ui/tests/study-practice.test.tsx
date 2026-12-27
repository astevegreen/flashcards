// @vitest-environment happy-dom
// A practice round on the Study screen: its answers never reach the schedule, so the buttons promise
// no next time and say so, and a finished round ends when the learner leaves.
import { buildStudyQueue } from '@flash/core';
import { act, useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { setStudyFilter, useStudyFilter, type StudySession } from '../src/study/filterStore.ts';
import { createPracticeSession } from '../src/study/studySessions.ts';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  setStudyFilter(undefined);
  mounted = await teardownMounted(mounted);
});

/** Study on the sample Korean deck. */
async function mountStudy(): Promise<{ m: Mounted; deckId: string }> {
  mounted = await mountWithApp(<StudyTab />, {
    initialEvents: sampleEvents(),
  });
  const m = mounted;
  const deck = must([...m.app().state.decks.values()].find((d) => d.language === 'ko'));
  await act(async () => m.app().setActiveDeckId(deck.id));
  await flush();
  return { m, deckId: deck.id };
}

async function startPractice(m: Mounted, deckId: string): Promise<void> {
  const session = createPracticeSession(m.app(), {});
  await act(async () => setStudyFilter({ label: 'P', filter: {}, scope: { deckId }, session }));
  await flush();
}

/** Answers Good until the round has no card left. */
async function answerAll(m: Mounted): Promise<void> {
  for (let i = 0; i < 20 && byTestId(m, 'study-card'); i += 1) {
    if (!byTestId(m, 'rate-good')) await pressKey(' ');
    await flush();
    await pressKey('2');
    await flush();
  }
  expect(byTestId(m, 'study-card')).toBeNull();
}

let shown: string | undefined;
function FilterProbe() {
  const filter = useStudyFilter();
  useEffect(() => {
    shown = filter?.label;
  }, [filter]);
  return null;
}
const runningFilter = () => shown;

let leave: () => void = () => {};
/** Study beside a probe that outlives it, as another tab would. */
function StudyTab() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    leave = () => setOpen(false);
  }, []);
  return (
    <>
      <FilterProbe />
      {open && <StudyScreen onOpenLibrary={() => {}} />}
    </>
  );
}

async function leaveStudy(m: Mounted): Promise<void> {
  await act(async () => leave());
  await flush();
  expect(byTestId(m, 'study-counts')).toBeNull();
}

const buttonText = (m: Mounted) =>
  ['rate-again', 'rate-good', 'rate-easy'].map((id) => must(byTestId(m, id)).textContent);

describe('Study › practice', () => {
  it('leaves the next times off the answer buttons and keeps the number keys', async () => {
    const { m, deckId } = await mountStudy();
    await pressKey(' ');
    await flush();
    expect(buttonText(m)[0]).toMatch(/^Again\d+[a-z]+ · 1$/);

    await startPractice(m, deckId);
    if (!byTestId(m, 'rate-again')) await pressKey(' ');
    await flush();
    expect(buttonText(m)).toEqual(['Again1', 'Good2', 'Easy3']);
  });

  it('says beside the answer buttons that practice leaves the schedule alone', async () => {
    const { m, deckId } = await mountStudy();
    await pressKey(' ');
    await flush();
    expect(byTestId(m, 'practice-note')).toBeNull();
    await startPractice(m, deckId);
    if (!byTestId(m, 'rate-again')) await pressKey(' ');
    await flush();
    expect(byTestId(m, 'practice-note')?.textContent).toBe(
      "Practice answers don't change your schedule",
    );
  });

  it('ends a finished round on leaving Study, but not before, so its last answer can be undone', async () => {
    const { m, deckId } = await mountStudy();
    await startPractice(m, deckId);
    await answerAll(m);
    expect(runningFilter()).toBe('P');
    await pressKey('z');
    await flush();
    expect(byTestId(m, 'study-card')).not.toBeNull();
    await answerAll(m);

    await leaveStudy(m);
    expect(runningFilter()).toBeUndefined();
  });

  it('keeps an unfinished round on leaving Study', async () => {
    const { m, deckId } = await mountStudy();
    await startPractice(m, deckId);
    await leaveStudy(m);
    expect(runningFilter()).toBe('P');
  });

  it('keeps a finished round for whoever chose Practice as their default', async () => {
    const { m } = await mountStudy();
    await act(async () => m.app().updatePreferences({ study_method: 'practice' }));
    // The default starts a round of its own.
    for (let n = 0; n < 20 && !runningFilter(); n += 1) await flush();
    await answerAll(m);
    await leaveStudy(m);
    expect(runningFilter()).toBe('Practice');
  });

  it('keeps the next times in Review ahead, where answers count', async () => {
    const { m, deckId } = await mountStudy();
    // Same cards as the plain queue: only the session's kind matters to the buttons.
    const session: StudySession = {
      kind: 'ahead',
      buildQueue: (state, { deckId: id, ...now }) =>
        buildStudyQueue(state, { ...now, ...(id === undefined ? {} : { deckId: id }) }),
    };
    await act(async () => setStudyFilter({ label: 'A', filter: {}, scope: { deckId }, session }));
    await flush();
    await pressKey(' ');
    await flush();
    expect(buttonText(m)[1]).toMatch(/^Good\d+[a-z]+ · 2$/);
  });
});
