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
import { ONBOARDING_KV_KEY } from '../src/onboarding/onboardingState.ts';
import {
  advance,
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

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
  // The sync prompt was answered already, so a caught-up screen shows "All caught up" itself.
  const storage = createMemoryStorage();
  storage.kv.set(ONBOARDING_KV_KEY, { status: 'completed', at: T0, syncPrompt: 'dismissed' });
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    platform: createTestPlatform(storage),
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

/** Clicks the element `find` returns after a flush, failing when it is missing. */
async function press(what: string, find: () => Element | null): Promise<void> {
  const el = find();
  if (!el) throw new Error(`no ${what}`);
  await click(el);
  await flush();
}

const pressId = (m: Mounted, id: string) => press(id, () => byTestId(m, id));

async function reveal(m: Mounted, rating: 'rate-again' | 'rate-good'): Promise<void> {
  await pressId(m, 'reveal-button');
  await pressId(m, rating);
}

/** Back a card: Z (the Undo button is gone; swipe right and → do the same). */
async function undo(_m: Mounted): Promise<void> {
  await pressKey('z');
  await flush();
}

async function rateAgain(m: Mounted): Promise<void> {
  await reveal(m, 'rate-again');
}

/** Steps fake time a minute at a time, so each `useNow` tick commits. */
async function passMinutes(n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) await advance(60_000);
  await flush();
}

/** One step of a scenario: let fake time pass, or act on the screen. */
type Step = number | ((m: Mounted) => Promise<void>);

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

  // Card A, rated Again at +40 s, falls due at +100 s: after the +60 s tick and before the last
  // action at +110 s. That action must see the real time and show A, as the clock read in every
  // render did; a queue built at the last tick would leave A out.
  const rateGood: Step = (m) => reveal(m, 'rate-good');
  const redo: Step = (m) => pressId(m, 'study-redo');
  it.each<[string, Step[]]>([
    ['the next rating', [70_000, rateGood]],
    ['an undo', [10_000, rateGood, 60_000, undo]],
    ['a redo', [10_000, rateGood, 5_000, undo, 55_000, redo]],
  ])(
    'shows a learning card that fell due since the last tick after %s',
    async (_, steps) => {
      const words = ['사과', '바나나', '포도', '딸기'];
      const m = await mountDeck(words);
      await advance(40_000);
      const a = shownWord(m, words);
      await rateAgain(m);
      for (const step of steps) {
        expect(shownWord(m, words)).not.toBe(a);
        await (typeof step === 'number' ? advance(step) : step(m));
      }
      expect(shownWord(m, words)).toBe(a);
    },
    30_000,
  );

  it('rebuilds at once when a collection change lands after a study-day rollover', async () => {
    const m = await mountDeck(['사과']);
    // Graduate the only card to a review due days from now, so the screen is caught up.
    for (let i = 0; i < 10 && byTestId(m, 'reveal-button'); i += 1) {
      await rateGood(m);
      await passMinutes(15);
    }
    expect(byTestId(m, 'reveal-button')).toBeNull();
    expect(m.container.textContent).not.toContain('It will appear automatically');

    // The clock jumps a year on with no timer firing (a sleeping laptop, a hidden tab), and a
    // change (a sync, say) rebuilds the queue from the stale time: the rollover check must stamp
    // straight away rather than wait for its next hourly timer.
    vi.setSystemTime(Date.now() + 365 * 24 * 60 * 60 * 1000);
    await act(async () => m.app().updatePreferences({ auto_play_audio: false }));
    await flush();
    expect(byTestId(m, 'reveal-button')).not.toBeNull();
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
