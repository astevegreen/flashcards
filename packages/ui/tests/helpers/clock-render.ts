// Shared by the useNow render tests: a faked clock from a fixed start, and the roots a test
// mounts (a bare root, or an app through mountWithApp), torn down after each test.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import type { Mounted } from './app-harness.tsx';

/** What a test mounted; `tearDownSlots` unmounts and clears all of it. */
export interface RenderSlots {
  root?: Root | undefined;
  container?: HTMLElement | undefined;
  mounted?: Mounted | undefined;
}

/**
 * Fakes timers and `Date` from `t0` before each test (`vi.useFakeTimers()` fakes `Date.now` and
 * `setInterval` alike, which is how useNow ticks), and unmounts `slots` and restores real timers
 * after it.
 */
export function useFakeClockWithSlots(t0: number): RenderSlots {
  const slots: RenderSlots = {};
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    vi.setSystemTime(t0);
  });
  afterEach(async () => {
    await tearDownSlots(slots);
    vi.useRealTimers();
  });
  return slots;
}

/** Renders `ui` into a fresh root on the page, kept in `slots` for teardown. */
export async function renderBare(slots: RenderSlots, ui: ReactNode): Promise<Root> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  slots.container = container;
  slots.root = root;
  await act(async () => root.render(ui));
  return root;
}

/** Unmounts the bare root early (a test that checks what unmounting does). */
export async function unmountBare(slots: RenderSlots): Promise<void> {
  const root = slots.root;
  slots.root = undefined;
  if (root) await act(async () => root.unmount());
}

export async function tearDownSlots(slots: RenderSlots): Promise<void> {
  await unmountBare(slots);
  slots.container?.remove();
  slots.container = undefined;
  await slots.mounted?.unmount();
  slots.mounted = undefined;
}
