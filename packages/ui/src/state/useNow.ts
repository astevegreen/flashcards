import { useEffect, useState } from 'react';

/** The device clock and its local time-zone offset, as the core queue and stats contexts take them. */
export interface LocalClock {
  readonly nowMs: number;
  readonly tzOffsetMinutes: number;
}

/**
 * How often `useNow` ticks. Due counts and relative times ("in 3 min", "due today") change on a
 * scale of minutes, and each tick re-runs the screen's queue and filter work, so once a minute.
 */
export const NOW_TICK_MS = 60_000;

/** Reads the device clock. */
export function readLocalClock(): LocalClock {
  const nowMs = Date.now();
  return { nowMs, tzOffsetMinutes: -new Date(nowMs).getTimezoneOffset() };
}

/**
 * The wall-clock time for an event a click or an effect writes. Call it only outside render (in
 * a handler or an effect): during render, read `useNow()` instead, so the render stays pure.
 */
export function eventTimeMs(): number {
  return Date.now();
}

/**
 * A `now` that ticks every `intervalMs` while the page is visible, so a screen left open keeps its
 * due counts and relative times current without reading the clock during render (the React
 * Compiler purity rule). It stops while the page is hidden and reads the clock again the moment
 * the page shows. Tests drive it with fake timers (`vi.useFakeTimers()` fakes `Date.now` and
 * `setInterval` alike).
 */
export function useNow(intervalMs: number = NOW_TICK_MS): LocalClock {
  const [clock, setClock] = useState(readLocalClock);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = () => setClock(readLocalClock());
    const start = () => {
      timer ??= setInterval(tick, intervalMs);
    };
    const stop = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    };
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const onVisibility = () => {
      if (hidden()) {
        stop();
      } else {
        tick();
        start();
      }
    };
    if (!hidden()) start();
    if (typeof document === 'undefined') return stop;
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs]);

  return clock;
}
