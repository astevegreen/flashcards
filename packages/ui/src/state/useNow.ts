import { useEffect, useRef, useState } from 'react';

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

/** What `useNow` takes. */
export interface UseNowOptions {
  /** Tick interval; `NOW_TICK_MS` by default. */
  readonly intervalMs?: number;
  /**
   * Reads the clock again whenever this changes (compared with `Object.is`). Pass the app's
   * `stateVersion`, so a sync or a new event brings `now` forward at once: otherwise a learning
   * card that fell due since the last tick stays out of the due counts for up to a minute.
   */
  readonly refreshOn?: unknown;
}

/**
 * A `now` that ticks every `intervalMs` while the page is visible, so a screen left open keeps its
 * due counts and relative times current without reading the clock during render (the React
 * Compiler purity rule). It stops while the page is hidden and reads the clock again the moment
 * the page shows, or when `refreshOn` changes (one extra render after that change, from an
 * effect). Tests drive it with fake timers (`vi.useFakeTimers()` fakes `Date.now` and
 * `setInterval` alike).
 */
export function useNow(options: UseNowOptions = {}): LocalClock {
  const { intervalMs = NOW_TICK_MS, refreshOn } = options;
  const [clock, setClock] = useState(readLocalClock);
  const refreshedOn = useRef(refreshOn);

  useEffect(() => {
    if (Object.is(refreshedOn.current, refreshOn)) return;
    refreshedOn.current = refreshOn;
    setClock(readLocalClock());
  }, [refreshOn]);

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
