import { useCallback, useSyncExternalStore } from 'react';

/** Rows `[start, end)` of a fixed-row-height list to render, and the list's full height. */
export interface RowWindow {
  start: number;
  end: number;
  totalHeight: number;
}

/**
 * Rows to render for a list of `count` rows of `rowHeight` px scrolled to `scrollTop` in a viewport
 * `viewportHeight` px tall: every row the viewport touches plus `overscan` rows on each side. The
 * offset is clamped to the scrollable range, so a list that shrank under a deep scroll offset still
 * shows its last rows. A viewport of 0 px (not laid out yet) renders the first `overscan` rows.
 */
export function windowRows(
  count: number,
  rowHeight: number,
  scrollTop: number,
  viewportHeight: number,
  overscan: number,
): RowWindow {
  const totalHeight = Math.max(0, count) * rowHeight;
  if (count <= 0 || rowHeight <= 0) return { start: 0, end: 0, totalHeight };
  const height = Math.max(0, viewportHeight);
  const top = Math.min(Math.max(0, scrollTop), Math.max(0, totalHeight - height));
  const first = Math.min(count - 1, Math.floor(top / rowHeight));
  const last = Math.max(first, Math.ceil((top + height) / rowHeight)); // exclusive
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, last + overscan),
    totalHeight,
  };
}

const noop = () => undefined;

/**
 * Windowing for a scroll container whose rows all have the same height (the Browse list, §8). It
 * reads the container's scroll offset and height through `useSyncExternalStore`, so it holds no refs
 * and calls no setState: the React Compiler can memoize the screen that uses it, which it cannot do
 * with TanStack Virtual's `useVirtualizer`. The snapshot is the first visible row and the number of
 * rows the viewport can touch from it, so scrolling within a row re-renders nothing, and a part-row
 * offset still gets every touched row plus the full overscan below.
 *
 * Pass the element from a callback ref (`ref={setElement}` on a `useState` element).
 */
export function useFixedRowWindow(
  element: HTMLElement | null,
  count: number,
  rowHeight: number,
  overscan: number,
): RowWindow {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!element) return noop;
      element.addEventListener('scroll', onChange, { passive: true });
      const resizeObserver =
        typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onChange);
      resizeObserver?.observe(element);
      return () => {
        element.removeEventListener('scroll', onChange);
        resizeObserver?.disconnect();
      };
    },
    [element],
  );
  const getSnapshot = useCallback(() => {
    if (!element || rowHeight <= 0) return '0:0';
    const firstRow = Math.floor(Math.max(0, element.scrollTop) / rowHeight);
    // One row more than the height spans: the offset is floored to a whole row, so a part-row
    // scroll touches one more row at the bottom than the height alone covers. A container not
    // laid out yet (0 px) keeps 0, so it renders only the overscan rows.
    const height = Math.max(0, element.clientHeight);
    const rowsInView = height > 0 ? Math.ceil(height / rowHeight) + 1 : 0;
    return `${firstRow}:${rowsInView}`;
  }, [element, rowHeight]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => '0:0');
  const [firstRow = 0, rowsInView = 0] = snapshot.split(':').map(Number);
  return windowRows(count, rowHeight, firstRow * rowHeight, rowsInView * rowHeight, overscan);
}
