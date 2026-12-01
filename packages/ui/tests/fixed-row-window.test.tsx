// @vitest-environment happy-dom
// The Browse list's windowing (§8: virtualized Browse list): which rows render for a scroll offset,
// the overscan, a list shorter than its viewport, a list that shrank under a deep scroll offset, and
// a resize. happy-dom has no layout, so each test sets the container's scrollTop / clientHeight.
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFixedRowWindow, windowRows, type RowWindow } from '../src/browse/useFixedRowWindow.ts';
import { BrowseScreen } from '../src/screens/BrowseScreen.tsx';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('windowRows', () => {
  it('renders the rows the viewport touches plus the overscan on each side', () => {
    // Rows of 10 px, viewport 30 px at offset 100: rows 10-12 visible, 2 rows of overscan.
    expect(windowRows(100, 10, 100, 30, 2)).toEqual({ start: 8, end: 15, totalHeight: 1000 });
  });

  it('counts a row the viewport only partly shows', () => {
    // Offset 105 shows the lower half of row 10 through the upper half of row 13.
    expect(windowRows(100, 10, 105, 30, 0)).toEqual({ start: 10, end: 14, totalHeight: 1000 });
  });

  it('stops the overscan at both ends of the list', () => {
    expect(windowRows(100, 10, 0, 30, 5)).toEqual({ start: 0, end: 8, totalHeight: 1000 });
    expect(windowRows(100, 10, 970, 30, 5)).toEqual({ start: 92, end: 100, totalHeight: 1000 });
  });

  it('renders every row of a list shorter than its viewport', () => {
    expect(windowRows(3, 74, 0, 800, 8)).toEqual({ start: 0, end: 3, totalHeight: 222 });
  });

  it('clamps an offset past the end, so a list that shrank still shows its last rows', () => {
    expect(windowRows(20, 10, 5_000, 50, 1)).toEqual({ start: 14, end: 20, totalHeight: 200 });
    expect(windowRows(20, 10, -40, 50, 1)).toEqual({ start: 0, end: 6, totalHeight: 200 });
  });

  it('renders the overscan rows from the top before the viewport is laid out', () => {
    expect(windowRows(100, 74, 0, 0, 8)).toEqual({ start: 0, end: 8, totalHeight: 7400 });
  });

  it('renders nothing for an empty list', () => {
    expect(windowRows(0, 74, 300, 800, 8)).toEqual({ start: 0, end: 0, totalHeight: 0 });
  });

  it('keeps a 20k-row list to a viewport of rows', () => {
    const rows = windowRows(20_000, 74, 74 * 10_000, 740, 8);
    expect(rows).toEqual({ start: 9_992, end: 10_018, totalHeight: 1_480_000 });
  });
});

/** A ResizeObserver stand-in whose callbacks the test fires. */
const resizeCallbacks = new Set<() => void>();
class TestResizeObserver {
  private readonly fire: () => void;
  constructor(callback: ResizeObserverCallback) {
    this.fire = () => callback([], this as unknown as ResizeObserver);
  }
  observe() {
    resizeCallbacks.add(this.fire);
  }
  unobserve() {}
  disconnect() {
    resizeCallbacks.delete(this.fire);
  }
}

/** Gives `el` a settable scrollTop and clientHeight, as a laid-out scroll container has. */
function fakeLayout(el: HTMLElement, clientHeight: number) {
  const box = { scrollTop: 0, clientHeight };
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => box.scrollTop,
    set: (v: number) => {
      box.scrollTop = v;
    },
  });
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => box.clientHeight });
  return box;
}

let root: Root | undefined;
let host: HTMLElement | undefined;
let mounted: Mounted | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  host?.remove();
  host = undefined;
  await mounted?.unmount();
  mounted = undefined;
  resizeCallbacks.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useFixedRowWindow', () => {
  let seen: RowWindow | undefined;
  let renders = 0;
  function List({ count }: { count: number }) {
    const [el, setEl] = useState<HTMLDivElement | null>(null);
    seen = useFixedRowWindow(el, count, 10, 2);
    renders += 1;
    return createElement('div', { ref: setEl, 'data-testid': 'list' });
  }

  async function mountList(count: number, clientHeight: number) {
    vi.stubGlobal('ResizeObserver', TestResizeObserver);
    host = document.createElement('div');
    document.body.append(host);
    // Lay the container out before React reads it: patch the prototype for the first read.
    const box = { scrollTop: 0, clientHeight };
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(
      () => box.clientHeight,
    );
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(() => box.scrollTop);
    root = createRoot(host);
    await act(async () => root?.render(createElement(List, { count })));
    const list = must(host.querySelector<HTMLElement>('[data-testid="list"]'), 'the list');
    return {
      box,
      list,
      rerender: (next: number) =>
        act(async () => root?.render(createElement(List, { count: next }))),
    };
  }

  // A 30 px viewport on 10 px rows touches 4 rows at a part-row offset; the window keeps one row
  // of slack at the bottom for that, plus the 2 rows of overscan on each side.
  it('measures the container once it mounts and follows its scroll', async () => {
    const { box, list } = await mountList(100, 30);
    expect(seen).toEqual({ start: 0, end: 6, totalHeight: 1000 });

    box.scrollTop = 500;
    await act(async () => list.dispatchEvent(new Event('scroll')));
    expect(seen).toEqual({ start: 48, end: 56, totalHeight: 1000 });
  });

  it('keeps the full overscan below the last row a part-row offset touches', async () => {
    const { box, list } = await mountList(100, 30);
    // 505..535 px shows the lower half of row 50 through the upper half of row 53.
    box.scrollTop = 505;
    await act(async () => list.dispatchEvent(new Event('scroll')));
    const lastTouched = 53;
    expect(seen?.end).toBe(lastTouched + 2 + 1);
    expect(seen?.start).toBe(50 - 2);
  });

  it('re-renders nothing for a scroll that stays within the same row', async () => {
    const { box, list } = await mountList(100, 30);
    box.scrollTop = 500;
    await act(async () => list.dispatchEvent(new Event('scroll')));
    const before = renders;
    box.scrollTop = 507;
    await act(async () => list.dispatchEvent(new Event('scroll')));
    expect(renders).toBe(before);
  });

  it('follows a resize of the container', async () => {
    const { box } = await mountList(100, 30);
    box.clientHeight = 80;
    await act(async () => {
      for (const fire of resizeCallbacks) fire();
    });
    expect(seen).toEqual({ start: 0, end: 11, totalHeight: 1000 });
  });

  it('clamps to the last rows when the list shrinks under the scroll offset', async () => {
    const { box, list, rerender } = await mountList(100, 30);
    box.scrollTop = 900;
    await act(async () => list.dispatchEvent(new Event('scroll')));
    await rerender(10);
    expect(seen).toEqual({ start: 4, end: 10, totalHeight: 100 });
  });

  it('stops listening once unmounted', async () => {
    const { list } = await mountList(100, 30);
    const remove = vi.spyOn(list, 'removeEventListener');
    await act(async () => root?.unmount());
    root = undefined;
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function));
    expect(resizeCallbacks.size).toBe(0);
  });
});

describe('the Browse list', () => {
  it('renders only the rows in view and moves them with the scroll', async () => {
    vi.stubGlobal('ResizeObserver', TestResizeObserver);
    mounted = await mountWithApp(createElement(BrowseScreen), { initialEvents: sampleEvents() });
    await flush();
    const list = must(
      mounted.container.querySelector<HTMLElement>('[data-testid="browse-list"]'),
      'the list',
    );
    const rows = () => [...list.querySelectorAll<HTMLElement>('[data-testid^="browse-row-"]')];
    const total = Number(
      /\((\d+)\)/.exec(
        mounted.container.querySelector('[data-testid="browse-select-all"]')?.parentElement
          ?.textContent ?? '',
      )?.[1],
    );
    expect(total).toBeGreaterThan(10);

    // A 74 px viewport touches up to 2 rows: those plus 8 overscan rows below them.
    const box = fakeLayout(list, 74);
    await act(async () => {
      for (const fire of resizeCallbacks) fire();
    });
    expect(rows()).toHaveLength(10);
    expect(rows()[0]?.style.transform).toBe('translateY(0px)');
    expect(rows()[0]?.style.height).toBe('74px');
    expect(list.firstElementChild?.getAttribute('style')).toContain(`height: ${total * 74}px`);

    // Scrolled to the end: the last rows and the 8 above them, each at its own offset.
    box.scrollTop = (total - 1) * 74;
    await act(async () => list.dispatchEvent(new Event('scroll')));
    const tops = rows().map((row) => row.style.transform);
    expect(tops).toHaveLength(10);
    expect(tops.at(-1)).toBe(`translateY(${(total - 1) * 74}px)`);
    expect(tops[0]).toBe(`translateY(${(total - 10) * 74}px)`);
  });
});
