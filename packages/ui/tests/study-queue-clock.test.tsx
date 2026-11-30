// @vitest-environment happy-dom
// StudyScreen reads its `now` from the shared minute-ticking `useNow` hook instead of the clock in
// every render (REACT_COMPILER_BASELINE `purity` cleared). These pin what that must not change: a
// tick alone never swaps the card being answered for one that just fell due, and a caught-up
// screen still wakes when its learning card falls due.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
} from '@flash/core';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { advance, flush, mountWithApp, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const T0 = Date.UTC(2026, 4, 1, 9, 0, 0);
const DECK = 'deck-queue-clock';

function deckEvents(words: readonly string[]): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'Clock',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0,
    ),
    ...words.map((word, i) =>
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(DECK, `n${i}`),
          deck_id: DECK,
          source_key: `n${i}`,
          fields: { word, meaning: `meaning of ${word}` },
          tags: [],
          created_order: i,
        },
        T0 + i + 1,
      ),
    ),
  ];
}

let mounted: Mounted | undefined;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(T0 + 60 * 60 * 1000);
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  vi.useRealTimers();
});

async function mountDeck(words: readonly string[]): Promise<Mounted> {
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    initialEvents: deckEvents(words),
  });
  const m = mounted;
  await act(async () => m.app().setActiveDeckId(DECK));
  await flush();
  return m;
}

/** The word on the card showing now, or undefined when none of `words` is on screen. */
function shownWord(m: Mounted, words: readonly string[]): string | undefined {
  const text = m.container.textContent ?? '';
  return words.find((w) => text.includes(w));
}

async function rateAgain(m: Mounted): Promise<void> {
  const reveal = byTestId(m, 'reveal-button');
  if (!reveal) throw new Error('no card to reveal');
  await click(reveal);
  const again = byTestId(m, 'rate-again');
  if (!again) throw new Error('no Again button');
  await click(again);
  await flush();
}

/** Steps fake time a minute at a time, so each `useNow` tick commits. */
async function passMinutes(n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) await advance(60_000);
  await flush();
}

describe('StudyScreen queue clock', () => {
  it('keeps the card on screen when a tick passes a learning card that fell due', async () => {
    const words = ['사과', '바나나', '포도', '딸기', '수박', '복숭아'];
    const m = await mountDeck(words);
    await rateAgain(m);
    const onScreen = shownWord(m, words);
    expect(onScreen).toBeDefined();

    // The card rated Again falls due within these minutes; the ticks must not swap it in.
    await passMinutes(15);
    expect(shownWord(m, words)).toBe(onScreen);
    expect(byTestId(m, 'reveal-button')).not.toBeNull();
  }, 30_000);

  // The minute tick lands at +60 s; card A (rated Again at +40 s) falls due at +100 s, between
  // that tick and the next action at +110 s. The action must see the real time and show A, as the
  // clock read in every render did; a queue built at the last tick would leave A out.
  async function rateAgainAtFortySeconds(m: Mounted, words: readonly string[]) {
    await advance(40_000);
    const a = shownWord(m, words);
    await rateAgain(m);
    expect(shownWord(m, words)).not.toBe(a);
    return a;
  }

  it('shows a learning card that fell due since the last tick after the next rating', async () => {
    const words = ['사과', '바나나', '포도', '딸기'];
    const m = await mountDeck(words);
    const a = await rateAgainAtFortySeconds(m, words);
    await advance(70_000);
    const reveal = byTestId(m, 'reveal-button');
    await click(reveal);
    await click(byTestId(m, 'rate-good'));
    await flush();
    expect(shownWord(m, words)).toBe(a);
  }, 30_000);

  it('shows a learning card that fell due since the last tick after an undo', async () => {
    const words = ['사과', '바나나', '포도', '딸기'];
    const m = await mountDeck(words);
    const a = await rateAgainAtFortySeconds(m, words);
    await advance(10_000);
    await click(byTestId(m, 'reveal-button'));
    await click(byTestId(m, 'rate-good'));
    await flush();
    await advance(60_000);
    const undo = m.container.querySelector('button[title^="Undo last review"]');
    if (!undo) throw new Error('no Undo button');
    await click(undo);
    await flush();
    expect(shownWord(m, words)).toBe(a);
  }, 30_000);

  it('shows a learning card that fell due since the last tick after a redo', async () => {
    const words = ['사과', '바나나', '포도', '딸기'];
    const m = await mountDeck(words);
    const a = await rateAgainAtFortySeconds(m, words);
    await advance(10_000);
    await click(byTestId(m, 'reveal-button'));
    await click(byTestId(m, 'rate-good'));
    await flush();
    await advance(5_000);
    const undo = m.container.querySelector('button[title^="Undo last review"]');
    if (!undo) throw new Error('no Undo button');
    await click(undo);
    await flush();
    expect(shownWord(m, words)).not.toBe(a);
    await advance(55_000);
    const redo = byTestId(m, 'study-redo');
    if (!redo) throw new Error('no Redo button');
    await click(redo);
    await flush();
    expect(shownWord(m, words)).toBe(a);
  }, 30_000);

  it('wakes a caught-up screen when its learning card falls due', async () => {
    const m = await mountDeck(['사과']);
    for (let i = 0; i < 10 && byTestId(m, 'reveal-button'); i += 1) await rateAgain(m);
    expect(byTestId(m, 'reveal-button')).toBeNull();
    expect(m.container.textContent).toContain('It will appear automatically');

    await passMinutes(15);
    expect(byTestId(m, 'reveal-button')).not.toBeNull();
  }, 30_000);
});
