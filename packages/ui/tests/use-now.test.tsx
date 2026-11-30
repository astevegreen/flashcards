// @vitest-environment happy-dom
// The shared ticking clock (#156/#158/#162): screens read `now` from useNow() instead of the clock
// during render. It ticks once a minute, stops while the page is hidden and reads the clock again
// as soon as the page shows.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { NOW_TICK_MS, useNow, type LocalClock } from '../src/state/useNow.ts';
import {
  advance,
  flush,
  mountWithApp,
  newCard,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';

const T0 = Date.UTC(2026, 10, 1, 9, 0, 0);
const MINUTE_MS = 60_000;

let visibility: DocumentVisibilityState = 'visible';
function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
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
  Reflect.deleteProperty(document, 'visibilityState');
});

/** Mounts a probe that records every clock useNow() hands it. */
async function mountProbe(intervalMs?: number): Promise<LocalClock[]> {
  const seen: LocalClock[] = [];
  function Probe() {
    seen.push(useNow(intervalMs === undefined ? {} : { intervalMs }));
    return null;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  await act(async () => r.render(createElement(Probe)));
  return seen;
}

async function tick(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('useNow', () => {
  it('starts at the mount time with the local offset, and ticks once a minute', async () => {
    const seen = await mountProbe();
    expect(seen.at(-1)).toEqual({ nowMs: T0, tzOffsetMinutes: -new Date(T0).getTimezoneOffset() });
    await tick(NOW_TICK_MS - 1);
    expect(seen.at(-1)?.nowMs).toBe(T0);
    await tick(1);
    expect(seen.at(-1)?.nowMs).toBe(T0 + NOW_TICK_MS);
    await tick(NOW_TICK_MS);
    expect(seen.at(-1)?.nowMs).toBe(T0 + 2 * NOW_TICK_MS);
    expect(NOW_TICK_MS).toBe(MINUTE_MS);
  });

  it('takes another interval', async () => {
    const seen = await mountProbe(5_000);
    await tick(5_000);
    expect(seen.at(-1)?.nowMs).toBe(T0 + 5_000);
  });

  it('stops while the page is hidden and reads the clock again when it shows', async () => {
    const seen = await mountProbe();
    await act(async () => setVisibility('hidden'));
    const renders = seen.length;
    await tick(10 * MINUTE_MS);
    expect(seen).toHaveLength(renders);
    expect(seen.at(-1)?.nowMs).toBe(T0);

    await act(async () => setVisibility('visible'));
    expect(seen.at(-1)?.nowMs).toBe(T0 + 10 * MINUTE_MS);
    // Ticking resumes a full interval after the page showed.
    await tick(NOW_TICK_MS);
    expect(seen.at(-1)?.nowMs).toBe(T0 + 11 * MINUTE_MS);
  });

  it('does not tick when mounted on a hidden page, until the page shows', async () => {
    visibility = 'hidden';
    const seen = await mountProbe();
    await tick(5 * MINUTE_MS);
    expect(seen.at(-1)?.nowMs).toBe(T0);
    await act(async () => setVisibility('visible'));
    expect(seen.at(-1)?.nowMs).toBe(T0 + 5 * MINUTE_MS);
  });

  it('clears its timer and listener on unmount', async () => {
    await mountProbe();
    expect(vi.getTimerCount()).toBe(1);
    const r = root;
    root = undefined;
    await act(async () => r?.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('LibraryScreen due counts tick', () => {
  it('shows a learning card as due once its step passes, with the screen left open', async () => {
    mounted = await mountWithApp(createElement(LibraryScreen, { onStudyDeck: () => undefined }), {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    const card = newCard(m);
    const learning = () =>
      [...m.container.querySelectorAll('span')]
        .map((s) => /^(\d+) learning$/.exec(s.textContent?.trim() ?? ''))
        .filter((x) => x !== null)
        .reduce((sum, x) => sum + Number(x[1]), 0);
    expect(learning()).toBe(0);
    await act(async () => m.app().rateCard(card, 1, 1000));
    await flush();
    // Again puts the card on a learning step a few minutes out: not due yet.
    const justRated = learning();
    expect(justRated).toBe(0);
    for (let i = 0; i < 30; i += 1) await advance(MINUTE_MS);
    await flush();
    expect(learning()).toBeGreaterThan(justRated);
  }, 30_000);
});
