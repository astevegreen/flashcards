// @vitest-environment happy-dom
// Browse filters the collection on the clock only for "Due today": any other filter must not run
// again on a `useNow` tick or on the clock's catch-up render after an edit (20k-card collections).
import * as core from '@flash/core';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowseScreen } from '../src/screens/BrowseScreen.tsx';
import { NOW_TICK_MS } from '../src/state/useNow.ts';
import {
  advance,
  flush,
  mountWithApp,
  must,
  newCard,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';

vi.mock('@flash/core', async (importOriginal) => {
  const actual = await importOriginal<typeof core>();
  return { ...actual, filterBrowseNoteIds: vi.fn(actual.filterBrowseNoteIds) };
});

const filterSpy = vi.mocked(core.filterBrowseNoteIds);

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  filterSpy.mockClear();
});

async function mountBrowse(): Promise<Mounted> {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    now: new Date(2026, 2, 10, 12, 0, 0, 0),
  });
  const m = await mountWithApp(createElement(BrowseScreen), { initialEvents: sampleEvents() });
  await flush();
  return m;
}

async function chooseState(m: Mounted, value: string): Promise<void> {
  const select = must(
    m.container.querySelector<HTMLSelectElement>('[data-testid="browse-state-filter"]'),
    'the state filter',
  );
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}

describe('Browse filter and the clock', () => {
  it('without "Due today", a clock tick does not filter the collection again', async () => {
    mounted = await mountBrowse();
    expect(filterSpy).toHaveBeenCalled();
    filterSpy.mockClear();
    await advance(NOW_TICK_MS);
    await flush();
    expect(filterSpy).not.toHaveBeenCalled();
  });

  it('without "Due today", an edit filters the collection once, not again for the clock', async () => {
    mounted = await mountBrowse();
    filterSpy.mockClear();
    const m = mounted;
    await act(async () => m.app().rateCard(newCard(m), 3, 1000));
    await flush();
    expect(filterSpy).toHaveBeenCalledTimes(1);
  });

  it('with "Due today", a clock tick filters again on the new time', async () => {
    mounted = await mountBrowse();
    await chooseState(mounted, 'due');
    filterSpy.mockClear();
    await advance(NOW_TICK_MS);
    await flush();
    expect(filterSpy).toHaveBeenCalledTimes(1);
    const ctx = filterSpy.mock.lastCall?.[2];
    expect(ctx?.nowMs).toBe(Date.now());
  });
});
