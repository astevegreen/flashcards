// @vitest-environment happy-dom
// A practice round on the Study screen: answers that never reach the schedule promise no next time.
import { buildStudyQueue } from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { setStudyFilter, type StudySession } from '../src/study/filterStore.ts';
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
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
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
