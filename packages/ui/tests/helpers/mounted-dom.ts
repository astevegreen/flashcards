// Shared by the compiler-baseline render tests: per-test teardown, test-id lookup and clicks.
import { act } from 'react';
import { vi } from 'vitest';
import { must, type Mounted } from './app-harness.tsx';

/** Unmounts what a test mounted and restores timers and mocks; returns undefined to reset the slot. */
export async function teardownMounted(mounted: Mounted | undefined): Promise<undefined> {
  await mounted?.unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
  return undefined;
}

export const byTestId = <T extends Element = HTMLElement>(m: Mounted, id: string): T | null =>
  m.container.querySelector<T>(`[data-testid="${id}"]`);

export async function click(el: Element | null): Promise<void> {
  await act(async () => {
    must(el, 'element to click').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** Presses a study shortcut (`z` = back a card) on the window, as a keyboard user would. */
export async function pressKey(key: string): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}
