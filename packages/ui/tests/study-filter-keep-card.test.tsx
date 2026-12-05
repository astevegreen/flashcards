// @vitest-environment happy-dom
// Opening Filter mid-card hides the card instead of unmounting it, so the answer mode keeps its
// state (a half-typed answer, drawn strokes); closing Filter shows the very same card again.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('Study › Filter mid-card', () => {
  it('keeps the card mounted but hidden while the filter panel is open', async () => {
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await act(async () => m.app().setActiveDeckId([...m.app().state.decks.keys()][0]));
    await flush();
    await pressKey(' ');
    await flush();
    const card = must(byTestId(m, 'study-card'));
    const area = must(card.parentElement); // the card area the panel hides
    expect(area.hidden).toBe(false);

    await click(byTestId(m, 'study-filter-btn'));
    for (let i = 0; i < 20 && !byTestId(m, 'study-filter-panel'); i += 1) await flush();
    expect(byTestId(m, 'study-filter-panel')).not.toBeNull();
    expect(area.hidden).toBe(true);
    expect(card.isConnected).toBe(true);
    // Study keys pause while the panel owns the screen: "1" rates nothing.
    const reviews = () =>
      [...m.app().state.reviewsByCard.values()].reduce((n, list) => n + list.length, 0);
    const before = reviews();
    await pressKey('1');
    await flush();
    expect(reviews()).toBe(before);

    await click(byTestId(m, 'study-filter-close'));
    await flush();
    expect(byTestId(m, 'study-filter-panel')).toBeNull();
    expect(byTestId(m, 'study-card')).toBe(card);
    expect(area.hidden).toBe(false);
    // Still revealed: the reveal was not lost with the card.
    expect(byTestId(m, 'reveal-button')).toBeNull();
  }, 30_000);
});
