// @vitest-environment happy-dom
// Wave 1 (#184) leftovers: useNow() held `now` for up to a minute, so a sync or a new event did
// not bring it forward and a card due since the last tick stayed out of Library's due counts.
// It now reads the clock again when `refreshOn` (the app's stateVersion) changes. Also the tick
// tests StatsScreen and the panels lacked.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeCardFilter } from '@flash/core';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { StatsScreen } from '../src/screens/StatsScreen.tsx';
import { useApp } from '../src/state/AppContext.tsx';
import { NOW_TICK_MS, useNow, type LocalClock } from '../src/state/useNow.ts';
import { CustomStudySection } from '../src/study/CustomStudySection.tsx';
import {
  advance,
  flush,
  mountWithApp,
  must,
  newCard,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';

const T0 = Date.UTC(2026, 10, 1, 9, 0, 0);
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(T0);
});

let root: Root | undefined;
let container: HTMLElement | undefined;
let mounted: Mounted | undefined;
afterEach(async () => {
  if (root) {
    const r = root;
    await act(async () => r.unmount());
  }
  container?.remove();
  root = undefined;
  container = undefined;
  await mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
});

/** Moves the wall clock without firing any timer, as time passing between two ticks does. */
function jumpClock(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

/** A collection change that touches no card: bumps stateVersion, as a sync or an event does. */
async function touchCollection(m: Mounted): Promise<void> {
  const order = m.app().state.preferences.study_order === 'random' ? 'deck' : 'random';
  await act(async () => m.app().updatePreferences({ study_order: order }));
  await flush();
}

describe('useNow refreshOn', () => {
  async function mountProbe(initialKey: number) {
    const seen: LocalClock[] = [];
    function Probe({ k }: Readonly<{ k: number }>) {
      seen.push(useNow({ refreshOn: k }));
      return null;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    const r = createRoot(container);
    root = r;
    await act(async () => r.render(createElement(Probe, { k: initialKey })));
    const rerender = (k: number) => act(async () => r.render(createElement(Probe, { k })));
    return { seen, rerender };
  }

  it('reads the clock again when the key changes, and not on mount or an unchanged key', async () => {
    const { seen, rerender } = await mountProbe(0);
    // Mount reads the clock once: no extra render from the refresh effect.
    expect(seen).toHaveLength(1);
    jumpClock(30_000);
    await rerender(0);
    expect(seen.at(-1)?.nowMs).toBe(T0);
    await rerender(1);
    expect(seen.at(-1)?.nowMs).toBe(T0 + 30_000);
    // The tick keeps running (the jump moved the wall clock, not the timers).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOW_TICK_MS);
    });
    expect(seen.at(-1)?.nowMs).toBe(T0 + 30_000 + NOW_TICK_MS);
  });
});

function learningCount(m: Mounted): number {
  return [...m.container.querySelectorAll('span')]
    .map((s) => /^(\d+) learning$/.exec(s.textContent?.trim() ?? ''))
    .filter((x) => x !== null)
    .reduce((sum, x) => sum + Number(x[1]), 0);
}

describe('LibraryScreen due counts follow a collection change', () => {
  it('counts a learning card that fell due since the last tick as soon as the collection changes', async () => {
    mounted = await mountWithApp(createElement(LibraryScreen, { onStudyDeck: () => undefined }), {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    const card = newCard(m);
    await act(async () => m.app().rateCard(card, 1, 1000));
    await flush();
    expect(learningCount(m)).toBe(0);
    // The step passes between two ticks: no timer fires, so `now` is still the old one.
    jumpClock(30 * MINUTE_MS);
    await flush();
    expect(learningCount(m)).toBe(0);
    await touchCollection(m);
    expect(learningCount(m)).toBeGreaterThan(0);
  }, 30_000);
});

describe('StatsScreen', () => {
  const todayReviews = (m: Mounted) =>
    must(m.container.querySelector('[data-testid="stats-today-reviews"]'), 'today tile')
      .textContent;

  async function mountStatsWithReview(): Promise<Mounted> {
    mounted = await mountWithApp(createElement(StatsScreen), { initialEvents: sampleEvents() });
    const m = mounted;
    await act(async () => m.app().rateCard(newCard(m), 3, 1000));
    await flush();
    expect(todayReviews(m)).toContain('1');
    return m;
  }

  it('ticks: "Reviews today" resets once the day has passed, with the screen left open', async () => {
    const m = await mountStatsWithReview();
    jumpClock(2 * DAY_MS);
    await flush();
    expect(todayReviews(m)).toContain('1');
    await advance(NOW_TICK_MS);
    await flush();
    expect(todayReviews(m)).toContain('0');
  }, 30_000);

  it('reads the clock again on a collection change', async () => {
    const m = await mountStatsWithReview();
    jumpClock(2 * DAY_MS);
    await touchCollection(m);
    expect(todayReviews(m)).toContain('0');
  }, 30_000);
});

describe('CustomStudySection', () => {
  function Panel() {
    const app = useApp();
    return createElement(CustomStudySection, {
      state: app.state,
      stateVersion: app.stateVersion,
      deps: { state: app.state, emitEvents: app.emitEvents, getEventFactory: app.getEventFactory },
      deckIds: [],
      filter: normalizeCardFilter({}),
      onStart: () => undefined,
      onDone: () => undefined,
    });
  }
  const aheadCount = (m: Mounted) =>
    Number(
      must(m.container.querySelector('[data-testid="custom-ahead-count"]'), 'ahead count')
        .textContent,
    );

  async function mountPanelWithReview(): Promise<{ m: Mounted; before: number }> {
    mounted = await mountWithApp(createElement(Panel), { initialEvents: sampleEvents() });
    const m = mounted;
    await act(async () => m.app().rateCard(newCard(m), 3, 1000));
    await flush();
    return { m, before: aheadCount(m) };
  }

  it('ticks: the review-ahead count moves with the clock on an open panel', async () => {
    const { m, before } = await mountPanelWithReview();
    jumpClock(2 * DAY_MS);
    await flush();
    expect(aheadCount(m)).toBe(before);
    await advance(NOW_TICK_MS);
    await flush();
    expect(aheadCount(m)).not.toBe(before);
  }, 30_000);

  it('reads the clock again on a collection change', async () => {
    const { m, before } = await mountPanelWithReview();
    jumpClock(2 * DAY_MS);
    await touchCollection(m);
    expect(aheadCount(m)).not.toBe(before);
  }, 30_000);
});
