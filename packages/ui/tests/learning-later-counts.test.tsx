// @vitest-environment happy-dom
// A card just answered comes back later today. Study, Decks and the deck's description say so
// instead of "0 learning", which reads as if the card were lost.
import { act, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeckOverview } from '../src/library/DeckDescription.tsx';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
// Midday: in the last minute before the 04:00 rollover, a card due in a minute is due tomorrow.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 1, 12) });
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  vi.useRealTimers();
});

let openDecks: () => void = () => {};
function Tabs() {
  const [decks, setDecks] = useState(false);
  useEffect(() => {
    openDecks = () => setDecks(true);
  }, []);
  return decks ? (
    <LibraryScreen onStudyDeck={() => {}} />
  ) : (
    <StudyScreen onOpenLibrary={() => {}} />
  );
}

describe('learning cards that come back later today', () => {
  it('are named on Study and on Decks', async () => {
    mounted = await mountWithApp(<Tabs />, { initialEvents: sampleEvents() });
    const m = mounted;
    await flush();
    expect(byTestId(m, 'count-learning-later')).toBeNull();
    await pressKey(' ');
    await flush();
    await pressKey('1');
    await flush();
    expect(byTestId(m, 'count-learning')?.textContent).toBe('0');
    expect(byTestId(m, 'count-learning-later')?.textContent).toContain('1 later');
    expect(must(byTestId(m, 'study-due-counts')).textContent).toContain(
      '0 learning now, 1 later today',
    );

    await act(async () => openDecks());
    await vi.waitFor(async () => {
      await flush(1);
      expect(m.container.textContent).toContain('0 learning now, 1 later today');
    });
  }, 30_000);

  it('are named in the deck description', async () => {
    const counts = { new: 19, learning: 2, due: 0, learningLater: 3 };
    function Overview() {
      return (
        <DeckOverview
          deck={{ id: 'd1' } as never}
          description="About"
          counts={counts}
          onStart={() => {}}
          onClose={() => {}}
        />
      );
    }
    mounted = await mountWithApp(<Overview />, {});
    expect(mounted.container.textContent).toContain(
      'Today: 19 new · 2 learning now, 3 later today · 0 due',
    );
  });
});
