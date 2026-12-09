import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';

/**
 * One ask per app session (owner, 8 Dec 2026): the sync prompt, the swipe guide and the deck
 * language offer each wait for a session of their own, in that order of priority. The first ask
 * that shows keeps the session; while a higher ask still wants a session, a lower one waits.
 *
 * A session is one run of the app on one storage object (a page load, an app launch), so the
 * state is kept per `platform.storage`, like the onboarding record read.
 */
export type SessionAsk = 'sync' | 'swipe' | 'language';

const ASK_ORDER: readonly SessionAsk[] = ['sync', 'swipe', 'language'];

interface AskState {
  /** Higher asks that want a session (the lowest ask never blocks anyone). */
  readonly wanted: Readonly<Partial<Record<SessionAsk, boolean>>>;
  /** The ask this session showed. */
  readonly shown?: SessionAsk | undefined;
}

interface AskStore {
  state: AskState;
  listeners: Set<() => void>;
}

const stores = new WeakMap<object, AskStore>();

function storeFor(key: object): AskStore {
  let store = stores.get(key);
  if (!store) {
    store = { state: { wanted: {} }, listeners: new Set() };
    stores.set(key, store);
  }
  return store;
}

function update(store: AskStore, next: AskState): void {
  store.state = next;
  for (const listener of [...store.listeners]) listener();
}

/** Whether `ask` may show now: the session is free (no higher ask wants it) or already its own. */
export function canShowAsk(state: AskState, ask: SessionAsk): boolean {
  if (state.shown !== undefined) return state.shown === ask;
  for (const higher of ASK_ORDER) {
    if (higher === ask) return true;
    if (state.wanted[higher]) return false;
  }
  return true;
}

/** Whether `ask` may show now in the session kept for `key`. */
export function mayShowAsk(key: object, ask: SessionAsk): boolean {
  return canShowAsk(storeFor(key).state, ask);
}

/** Records whether `ask` wants a session (a higher ask that wants one makes the lower ones wait). */
export function setAskWanted(key: object, ask: SessionAsk, wanted: boolean): void {
  const store = storeFor(key);
  if (Boolean(store.state.wanted[ask]) === wanted) return;
  update(store, { ...store.state, wanted: { ...store.state.wanted, [ask]: wanted } });
}

/** Claims the session for `ask` once it is on screen. No-op when it may not show. */
export function markAskShown(key: object, ask: SessionAsk): void {
  const store = storeFor(key);
  if (store.state.shown !== undefined || !canShowAsk(store.state, ask)) return;
  update(store, { ...store.state, shown: ask });
}

/** Whether `ask` may show now; re-renders when that changes. */
export function useMayShowAsk(key: object, ask: SessionAsk): boolean {
  const store = storeFor(key);
  const subscribe = useCallback(
    (listener: () => void) => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    [store],
  );
  const read = () => canShowAsk(store.state, ask);
  return useSyncExternalStore(subscribe, read, read);
}

/** Claims the session for `ask` in the commit that first shows it (before it paints). */
export function useMarkAskShown(key: object, ask: SessionAsk, visible: boolean): void {
  useLayoutEffect(() => {
    if (visible) markAskShown(key, ask);
  }, [key, ask, visible]);
}
