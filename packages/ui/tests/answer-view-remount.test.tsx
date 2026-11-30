// @vitest-environment happy-dom
// #162 leftover: TypedAnswerPanel's re-grade on a preference flip would overwrite its card reset
// if a new card and the flip reached one render. It can't, because StudyScreen keys the answer view
// on the card, so a new card gets a new panel. This pins that remount.
import { BUILTIN_NOTE_TYPE_IDS, deriveNoteId } from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import type * as LaunchSourceCheck from '../src/sources/launchSourceCheck.ts';
import { DECK, deckEvents, deckState } from './helpers/answer-view.tsx';
import { flush, mountWithApp, must, typeInto, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, teardownMounted } from './helpers/mounted-dom.ts';

// The launch check's own promise, so the test acts only after it has finished.
const check = vi.hoisted(() => ({ runs: [] as Promise<void>[] }));
vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof LaunchSourceCheck>();
  return {
    ...actual,
    runLaunchSourceCheck: (...args: Parameters<typeof actual.runLaunchSourceCheck>) => {
      const run = actual.runLaunchSourceCheck(...args);
      check.runs.push(run);
      return run;
    },
  };
});

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  check.runs.length = 0;
});

/** Flushes React until `assertion` passes (lazy chunks, the 50 ms launch timer). */
const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

describe('StudyScreen answer view', () => {
  it('mounts a new typed panel for a card switched in without a rating', async () => {
    const notes = [
      { word: '사과', meaning: 'apple' },
      { word: '바나나', meaning: 'banana' },
    ];
    // The same two notes, with every Korean layout answered by typing.
    const typed = deckState(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', notes);
    const layouts = [...typed.layouts.values()].filter(
      (l) => l.note_type_id === BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
    );
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', notes),
    });
    const m = mounted;
    await settle(() => expect(check.runs).toHaveLength(1));
    await act(async () => {
      await check.runs[0];
    });
    await act(async () => {
      const factory = m.app().getEventFactory();
      m.app().emitEvents(
        layouts.map((layout) =>
          factory.create('LayoutChanged', { layout: { ...layout, answer_mode: 'typed' } }),
        ),
      );
      m.app().setActiveDeckId(DECK);
    });

    const input = () => must(byTestId<HTMLInputElement>(m, 'typed-answer-input'), 'the input');
    const first = await settle(input);
    await typeInto(first, '사');
    const front = () => must(byTestId(m, 'study-card'), 'the card').textContent;
    const firstFront = front();
    const shown = [0, 1]
      .map((i) => ({ id: deriveNoteId(DECK, `n${i}`), ...must(notes[i], 'a note') }))
      .find((n) => firstFront.includes(n.word) !== firstFront.includes(n.meaning));

    // Archived elsewhere (a sync merge, Browse): the other note's card arrives with no rating.
    await act(async () => m.app().setNoteArchived(must(shown, 'the shown note').id, true));
    const second = await settle(input);
    expect(front()).not.toBe(firstFront);
    expect(second).not.toBe(first);
    expect(second.value).toBe('');
  }, 30_000);
});
