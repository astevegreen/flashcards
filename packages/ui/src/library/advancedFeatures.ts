import { BUILTIN_LAYOUTS, type CollectionState } from '@flash/core';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useApp } from '../state/AppContext.tsx';

/**
 * The "Advanced features" switch: courses, lesson pages, linked sources, the FSRS optimizer and
 * the layout builders are hidden until it is on. The user's explicit choice is a per-device
 * preference in `localStorage` (never synced); with no choice yet it turns on once the collection
 * uses one of them, and that is saved as the choice, so nobody loses a feature they rely on.
 * Hiding only skips rendering; no data changes.
 */
export const ADVANCED_FEATURES_KEY = 'flash.advancedFeatures';

function readChoice(): boolean | undefined {
  try {
    const raw = globalThis.localStorage?.getItem(ADVANCED_FEATURES_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return undefined;
  } catch {
    return undefined;
  }
}

let current: boolean | undefined;
let loaded = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

function getChoice(): boolean | undefined {
  if (!loaded) {
    current = readChoice();
    loaded = true;
  }
  return current;
}

function onStorage(e: StorageEvent): void {
  if (e.key !== null && e.key !== ADVANCED_FEATURES_KEY) return;
  current = readChoice();
  loaded = true;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) globalThis.addEventListener?.('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) globalThis.removeEventListener?.('storage', onStorage);
  };
}

export function setAdvancedFeatures(on: boolean): void {
  current = on;
  loaded = true;
  try {
    globalThis.localStorage?.setItem(ADVANCED_FEATURES_KEY, on ? '1' : '0');
  } catch {
    // Storage blocked: the choice holds until reload.
  }
  notify();
}

/**
 * "Reset Local Device Data": drops the saved choice, so the switch behaves as on a fresh install.
 * Call it once the empty collection is in place, or auto-detection saves "on" again.
 */
export function forgetAdvancedFeatures(): void {
  try {
    globalThis.localStorage?.removeItem(ADVANCED_FEATURES_KEY);
  } catch {
    // Storage blocked: nothing was saved to begin with.
  }
  current = undefined;
  loaded = true;
  notify();
}

/** Tests: forget the cached choice so the next read goes to storage again. */
export function resetAdvancedFeaturesCache(): void {
  loaded = false;
  current = undefined;
  notify();
}

const BUILTIN_LAYOUT_IDS = new Set(BUILTIN_LAYOUTS.map((l) => l.id));

/**
 * True when the collection already uses an advanced feature: a course, a lesson page, a deck
 * linked to a source or subscription, optimizer-fitted FSRS weights, or a layout the user built
 * or tuned (a custom id, ruby display, or an optional-card rule).
 */
export function collectionUsesAdvancedFeatures(
  state: Pick<CollectionState, 'courses' | 'pages' | 'decks' | 'deckFsrsParams' | 'layouts'>,
): boolean {
  if (state.courses.size > 0 || state.pages.size > 0) return true;
  for (const deck of state.decks.values()) {
    if (deck.source && deck.source.kind !== 'native') return true;
  }
  for (const versions of state.deckFsrsParams.values()) {
    if (versions.some((v) => v.params.w !== undefined)) return true;
  }
  for (const layout of state.layouts.values()) {
    if (
      !BUILTIN_LAYOUT_IDS.has(layout.id) ||
      layout.ruby_display !== undefined ||
      layout.required_field !== undefined
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The switch's effective value and its setter; an explicit choice beats auto-detection. Auto-on
 * is saved the first time it is detected, so the switch stays on until the user turns it off:
 * deleting the last course or lesson page must not hide the place to create one.
 */
export function useAdvancedFeatures(): [boolean, (on: boolean) => void] {
  const { state, stateVersion } = useApp();
  const choice = useSyncExternalStore(subscribe, getChoice, () => undefined);
  const detected = useMemo(
    () => choice === undefined && collectionUsesAdvancedFeatures(state),
    // `state` mutates in place; `stateVersion` is the change signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [choice, state, stateVersion],
  );
  useEffect(() => {
    if (detected) setAdvancedFeatures(true);
  }, [detected]);
  return [choice ?? detected, setAdvancedFeatures];
}
