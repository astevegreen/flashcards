// @vitest-environment happy-dom
import { createHlcState, type CollectionState, type FlashEvent } from '@flash/core';
import { SERIALIZED_STATE_FORMAT_VERSION, snapshotNeedsLogReplay } from '@flash/core/snapshot';
import { createInitialSyncCursor } from '@flash/core/sync';
import {
  LocalSnapshotUnreadableError,
  type DeviceMeta,
  type LocalSnapshotRecord,
} from '@flash/platform';
import { createElement, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WriterSetup } from '../src/writer-lock.ts';
import {
  DEVICE,
  deviceLog,
  logWithLaterChange,
  snapshotOf,
} from './helpers/cold-start-fixtures.ts';

/**
 * `main.tsx` hands `holdWriter` a `booted` promise. A take-over request from another tab is
 * honoured only once it resolves, so every way boot can end must resolve it: the app exposing its
 * persist queue, `boot()` rejecting, and a first render that throws (no effects run then). A crash
 * of the waiting screen, which shares the root, must not: boot hasn't started then.
 */

interface AppProps {
  initialState?: CollectionState;
  historyIncomplete?: boolean;
  exposeWhenSaved?: (whenSaved: () => Promise<void>) => void;
}

const control = vi.hoisted(() => ({
  booted: undefined as Promise<void> | undefined,
  storage: {} as Record<string, unknown>,
  App: (() => null) as (props: AppProps) => null,
  /** Rendered through `holdWriter`'s `render` while this tab waits for the lock, when set. */
  WaitingScreen: undefined as (() => null) | undefined,
  /** Gives this tab the lock; `holdWriter` resolves at once when no waiting screen is set. */
  grantLock: (() => undefined) as () => void,
  /** The `onStorageUpgrade` callback main.tsx gave `createWebPlatform`. */
  upgrade: undefined as (() => void) | undefined,
}));

vi.mock('@flash/platform-web', () => ({
  resolveDeviceFromUrl: () => ({}),
  createWebPlatform: (o: { onStorageUpgrade?: () => void }) => {
    control.upgrade = o.onStorageUpgrade;
    return { storage: control.storage, hasDeviceSlug: false, deviceId: 'web-t' };
  },
}));
vi.mock('@flash/ui', () => ({ FlashcardsApp: (props: AppProps) => control.App(props) }));
vi.mock('../src/writer-lock.ts', () => ({
  usableLocks: () => ({ request: () => Promise.resolve() }),
  holdWriter: (s: WriterSetup) => {
    control.booted = s.booted;
    const screen = control.WaitingScreen;
    if (!screen) return Promise.resolve();
    s.render(createElement(screen));
    return new Promise<void>((r) => {
      control.grantLock = r;
    });
  },
}));
vi.mock('../src/styles.css', () => ({}));

const meta: DeviceMeta = {
  deviceId: 'web-t',
  seq: 0,
  hlc: createHlcState('web-t', 0),
  seeded: true,
};

function storage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    dbName: 'flashcards-db-boot-test',
    getSyncConfig: async () => undefined,
    getSyncCursor: async () => undefined,
    getDeviceMeta: async () => meta,
    setDeviceMeta: async () => undefined,
    getDeviceEventsAfterSeq: async () => [],
    getLocalSnapshot: async () => undefined,
    getAllEvents: async () => [],
    ...overrides,
  };
}

/** Starts `main.tsx` afresh and returns the `booted` promise it gave `holdWriter`. */
async function startMain(): Promise<{ booted: Promise<void> }> {
  vi.resetModules();
  control.booted = undefined;
  await import('../src/main.tsx');
  await vi.waitFor(() => expect(control.booted).toBeDefined());
  // Wrapped: an async function returning the promise itself would wait for it.
  return { booted: control.booted as unknown as Promise<void> };
}

/** Whether `p` resolves within `ms`. */
function resolvesWithin(p: Promise<void>, ms: number): Promise<boolean> {
  return Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(r, ms, false))]);
}

let reportError: ReturnType<typeof vi.fn>;
beforeEach(() => {
  control.WaitingScreen = undefined;
  document.body.innerHTML = '<div id="root"></div>';
  reportError = vi.fn();
  vi.stubGlobal('reportError', reportError);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('main.tsx resolves `booted` however boot ends', () => {
  it('when the app exposes its persist queue, and not before', async () => {
    let expose: (() => void) | undefined;
    control.storage = storage();
    control.App = ({ exposeWhenSaved }) => {
      useEffect(() => {
        expose = () => exposeWhenSaved?.(async () => undefined);
      }, [exposeWhenSaved]);
      return null;
    };
    const { booted } = await startMain();
    await vi.waitFor(() => expect(expose).toBeDefined());
    // Rendered, but the persist queue isn't exposed yet: a handoff must still wait.
    expect(await resolvesWithin(booted, 50)).toBe(false);
    expose?.();
    expect(await resolvesWithin(booted, 1000)).toBe(true);
    expect(reportError).not.toHaveBeenCalled();
  });

  it('when the first render throws (no effect runs), and the error is still reported', async () => {
    const crash = new Error('render failed');
    control.storage = storage();
    control.App = () => {
      throw crash;
    };
    const { booted } = await startMain();
    expect(await resolvesWithin(booted, 2000)).toBe(true);
    expect(reportError).toHaveBeenCalledWith(crash);
  });

  it('not when the waiting screen throws: only once the app, rendered later, exposes its queue', async () => {
    const crash = new Error('waiting screen failed');
    let expose: (() => void) | undefined;
    control.storage = storage();
    control.WaitingScreen = () => {
      throw crash;
    };
    control.App = ({ exposeWhenSaved }) => {
      useEffect(() => {
        expose = () => exposeWhenSaved?.(async () => undefined);
      }, [exposeWhenSaved]);
      return null;
    };
    const { booted } = await startMain();
    await vi.waitFor(() => expect(reportError).toHaveBeenCalledWith(crash));
    // Still waiting for the lock: boot hasn't read or written anything yet.
    expect(await resolvesWithin(booted, 50)).toBe(false);
    control.grantLock();
    await vi.waitFor(() => expect(expose).toBeDefined());
    // The app is rendered but hasn't exposed its persist queue: a handoff must still wait.
    expect(await resolvesWithin(booted, 50)).toBe(false);
    expose?.();
    expect(await resolvesWithin(booted, 1000)).toBe(true);
  });

  it('when boot() rejects, and the rejection is still thrown', async () => {
    const failure = new Error('storage gone');
    control.storage = storage({ getSyncConfig: () => Promise.reject(failure) });
    control.App = () => null;
    // boot()'s rethrow is an unhandled rejection by design; catch it here instead of vitest.
    const others = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const unhandled = new Promise<unknown>((r) => process.once('unhandledRejection', r));
    try {
      const { booted } = await startMain();
      expect(await resolvesWithin(booted, 1000)).toBe(true);
      expect(await unhandled).toBe(failure);
    } finally {
      process.removeAllListeners('unhandledRejection');
      for (const l of others) process.on('unhandledRejection', l);
    }
  });
});

/** index.html's boot splash, as React finds it in #root. */
const SPLASH_HTML =
  '<div id="root"><div class="boot-splash"><p>Flashcards</p><p id="boot-late">x</p></div></div>';

/** index.html's retry screen, beside #root, hidden until the collection fails to open in time. */
const STUCK_HTML = '<div id="boot-stuck" hidden><p>x</p><a href="">Try again</a></div>';

describe('boot() reads storage in one round, under the splash', () => {
  it('issues the four boot reads together, before any of them answers', async () => {
    const called: string[] = [];
    const answers: (() => void)[] = [];
    /** A read that records its call and answers `value` only when the test says so. */
    const held =
      <T>(name: string, value: T) =>
      () => {
        called.push(name);
        return new Promise<T>((r) => answers.push(() => r(value)));
      };
    let handed = false;
    control.storage = storage({
      getSyncConfig: held('config', undefined),
      getSyncCursor: held('cursor', undefined),
      getDeviceMeta: held('meta', meta),
      getLocalSnapshot: held('snapshot', undefined),
    });
    control.App = () => {
      handed = true;
      return null;
    };
    await startMain();
    await vi.waitFor(() => expect(called).toHaveLength(4));
    expect(called).toEqual(expect.arrayContaining(['config', 'cursor', 'meta', 'snapshot']));
    expect(handed).toBe(false);
    for (const answer of answers) answer();
    await vi.waitFor(() => expect(handed).toBe(true));
  });

  it('marks each boot phase for timing', async () => {
    performance.clearMarks();
    let handed = false;
    control.storage = storage();
    control.App = () => {
      handed = true;
      return null;
    };
    await startMain();
    await vi.waitFor(() => expect(handed).toBe(true));
    const names = performance.getEntriesByType('mark').map((m) => m.name);
    expect(names).toEqual(['boot:start', 'boot:platform', 'boot:lock', 'boot:reads', 'boot:state']);
  });

  it("the app's first render replaces the splash", async () => {
    document.body.innerHTML = SPLASH_HTML;
    control.storage = storage();
    control.App = () => createElement('p', { id: 'app' }, 'study') as never;
    await startMain();
    await vi.waitFor(() => expect(document.getElementById('app')).not.toBeNull());
    expect(document.querySelector('.boot-splash')).toBeNull();
  });

  it('the other-tab screen replaces the splash while this tab waits', async () => {
    document.body.innerHTML = SPLASH_HTML;
    control.storage = storage();
    control.WaitingScreen = () => createElement('p', { id: 'waiting' }, 'open elsewhere') as never;
    control.App = () => null;
    await startMain();
    await vi.waitFor(() => expect(document.getElementById('waiting')).not.toBeNull());
    expect(document.querySelector('.boot-splash')).toBeNull();
    control.grantLock();
  });

  it('a failed boot leaves the splash up, whose reload line CSS shows later', async () => {
    document.body.innerHTML = `${SPLASH_HTML}${STUCK_HTML}`;
    const failure = new Error('storage gone');
    control.storage = storage({ getLocalSnapshot: () => Promise.reject(failure) });
    control.App = () => null;
    const others = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const unhandled = new Promise<unknown>((r) => process.once('unhandledRejection', r));
    try {
      await startMain();
      expect(await unhandled).toBe(failure);
      expect(document.getElementById('boot-late')).not.toBeNull();
      expect(document.getElementById('boot-stuck')?.hidden).toBe(true);
    } finally {
      process.removeAllListeners('unhandledRejection');
      for (const l of others) process.on('unhandledRejection', l);
    }
  });

  it('keeps the reload hint on a slow boot, and swaps it while storage upgrades', async () => {
    document.body.innerHTML = SPLASH_HTML;
    control.storage = storage({ getLocalSnapshot: () => new Promise(() => undefined) });
    control.App = () => null;
    await startMain();
    const late = document.getElementById('boot-late');
    expect(late?.textContent).toBe('x');
    control.upgrade?.();
    expect(late?.textContent).toBe('Updating your cards. Keep this page open.');
  });

  it('a collection that did not open in time shows the retry screen', async () => {
    document.body.innerHTML = `${SPLASH_HTML}${STUCK_HTML}`;
    // main.tsx tells it by name, which lazy-storage.test.ts pins.
    const failure = Object.assign(new Error('slow'), { name: 'StorageOpenTimeoutError' });
    control.storage = storage({ getDeviceMeta: () => Promise.reject(failure) });
    control.App = () => null;
    const others = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    const unhandled = new Promise<unknown>((r) => process.once('unhandledRejection', r));
    try {
      await startMain();
      expect(await unhandled).toBe(failure);
      const stuck = document.getElementById('boot-stuck');
      expect(stuck?.hidden).toBe(false);
      expect(stuck?.querySelector('a')?.getAttribute('href')).toBe('');
    } finally {
      process.removeAllListeners('unhandledRejection');
      for (const l of others) process.on('unhandledRejection', l);
    }
  });
});

/** The new-cards-a-day settings of the handed decks that were changed from the default (20). */
function changedNewCardsPerDay(state: CollectionState | undefined): number[] {
  const all = [...(state?.decks.values() ?? [])].map((d) => d.settings.new_cards_per_day);
  return all.filter((n) => n !== 20);
}

describe('boot() hydrates from a local snapshot as planColdStart decides', () => {
  /** Boots with `record` as the stored snapshot and `log` as the stored log. */
  async function bootWithSnapshot(record: LocalSnapshotRecord, log: FlashEvent[]) {
    const getAllEvents = vi.fn(async () => log);
    const setLocalSnapshot = vi.fn(async (_record: LocalSnapshotRecord) => undefined);
    let handed: CollectionState | undefined;
    control.storage = storage({
      getLocalSnapshot: async () => record,
      getAllEvents,
      getEventsAfterLocalSeq: async () => ({ events: [], maxLocalSeq: record.localSeq + 7 }),
      getMaxLocalSeq: async () => 42,
      setLocalSnapshot,
    });
    control.App = (props) => {
      handed = props.initialState;
      return null;
    };
    await startMain();
    await vi.waitFor(() => expect(handed).toBeDefined());
    return { getAllEvents, setLocalSnapshot, state: handed };
  }

  it('a current snapshot is hydrated as it is: the log is not read and nothing is saved', async () => {
    const log = deviceLog();
    const { getAllEvents, setLocalSnapshot, state } = await bootWithSnapshot(
      snapshotOf(log),
      logWithLaterChange(log),
    );
    // The log holds a later change; only the snapshot's own state (5) can reach the app.
    expect(changedNewCardsPerDay(state)).toEqual([5]);
    expect(getAllEvents).not.toHaveBeenCalled();
    expect(setLocalSnapshot).not.toHaveBeenCalled();
  });

  it('an old-format snapshot with a complete log is replaced by that log, and saved again', async () => {
    const log = deviceLog();
    const record = snapshotOf(log, 2);
    expect(snapshotNeedsLogReplay(record.snapshot)).toBe(true);
    const { getAllEvents, setLocalSnapshot, state } = await bootWithSnapshot(
      record,
      logWithLaterChange(log),
    );
    // The replay carries the later change (9) that the old snapshot lacks.
    expect(changedNewCardsPerDay(state)).toEqual([9]);
    expect(getAllEvents).toHaveBeenCalledTimes(1);
    expect(setLocalSnapshot).toHaveBeenCalledTimes(1);
    const saved = setLocalSnapshot.mock.calls.at(0)?.at(0) as LocalSnapshotRecord;
    expect(snapshotNeedsLogReplay(saved.snapshot)).toBe(false);
    expect(saved.localSeq).toBe(42);
  });

  it('an old-format snapshot whose log has a gap is kept, and saved again in the current format', async () => {
    const log = deviceLog();
    const record = snapshotOf(log, 2);
    const { getAllEvents, setLocalSnapshot, state } = await bootWithSnapshot(
      record,
      logWithLaterChange(log).slice(1),
    );
    // Hydrated from the snapshot (5), not from the partial log (which holds the later 9).
    expect(changedNewCardsPerDay(state)).toEqual([5]);
    expect(getAllEvents).toHaveBeenCalledTimes(1);
    expect(setLocalSnapshot).toHaveBeenCalledTimes(1);
    const saved = setLocalSnapshot.mock.calls.at(0)?.at(0) as LocalSnapshotRecord;
    expect(snapshotNeedsLogReplay(saved.snapshot)).toBe(false);
    expect(saved.localSeq).toBe(record.localSeq + 7);
  });
});

describe('boot() never trusts a snapshot the log may not back (CS-02, CS-04)', () => {
  /** Boots with `getLocalSnapshot`, the stored `log` and a sync cursor that pulled `pulled`. */
  async function boot(
    getLocalSnapshot: () => Promise<LocalSnapshotRecord | undefined>,
    log: FlashEvent[],
    pulled: Record<string, number> = {},
  ) {
    const setLocalSnapshot = vi.fn(async (_record: LocalSnapshotRecord) => undefined);
    let handed: AppProps | undefined;
    control.storage = storage({
      getSyncCursor: async () => ({ ...createInitialSyncCursor(), remoteWatermarks: pulled }),
      getLocalSnapshot,
      getAllEvents: async () => log,
      getMaxLocalSeq: async () => 42,
      setLocalSnapshot,
    });
    control.App = (props) => {
      handed = props;
      return null;
    };
    await startMain();
    await vi.waitFor(() => expect(handed).toBeDefined());
    return { setLocalSnapshot, props: handed };
  }

  it.each<[string, (log: FlashEvent[]) => LocalSnapshotRecord]>([
    [
      'a plain snapshot saved again packed',
      (log) => snapshotOf(log, SERIALIZED_STATE_FORMAT_VERSION),
    ],
    ['the snapshot of a replayed log', (log) => snapshotOf(log, 2)],
  ])('boots when storage refuses %s, and logs why', async (_name, stored) => {
    const log = deviceLog();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const full = new Error('disk full');
    let handed: AppProps | undefined;
    const setLocalSnapshot = vi.fn(() => Promise.reject(full));
    control.storage = storage({
      getLocalSnapshot: async () => stored(log),
      getAllEvents: async () => log,
      getEventsAfterLocalSeq: async () => ({ events: [], maxLocalSeq: 42 }),
      getMaxLocalSeq: async () => 42,
      setLocalSnapshot,
    });
    control.App = (props) => {
      handed = props;
      return null;
    };
    await startMain();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.any(String), full));
    expect(setLocalSnapshot).toHaveBeenCalledTimes(1);
    expect(changedNewCardsPerDay(handed?.initialState)).toEqual([5]);
    warn.mockRestore();
  });

  it('a newer build snapshot ahead of the log: replays the log, saves nothing, says so', async () => {
    const log = deviceLog();
    const record = snapshotOf(log, SERIALIZED_STATE_FORMAT_VERSION + 1);
    const { setLocalSnapshot, props } = await boot(async () => record, log.slice(0, -1));
    // The settings change (5) is the last event: the newer snapshot that holds it isn't hydrated.
    expect(changedNewCardsPerDay(props?.initialState)).toEqual([]);
    expect(props?.historyIncomplete).toBe(true);
    expect(setLocalSnapshot).not.toHaveBeenCalled();
  });

  it('a missing chunk and a cursor ahead of the log: replays the log, saves nothing, says so', async () => {
    const log = deviceLog();
    const missing = new LocalSnapshotUnreadableError(
      'Part 2 of 3 of the saved snapshot is missing.',
    );
    const { setLocalSnapshot, props } = await boot(
      () => Promise.reject(missing),
      log.slice(0, -1),
      { [DEVICE]: log.length },
    );
    expect(props?.initialState?.decks.size).toBeGreaterThan(0);
    expect(props?.historyIncomplete).toBe(true);
    expect(setLocalSnapshot).not.toHaveBeenCalled();
  });

  it('a missing chunk and a cursor the log covers: boots on the log as usual', async () => {
    const log = deviceLog();
    const missing = new LocalSnapshotUnreadableError(
      'Part 2 of 3 of the saved snapshot is missing.',
    );
    const { props } = await boot(() => Promise.reject(missing), log, { [DEVICE]: log.length });
    expect(changedNewCardsPerDay(props?.initialState)).toEqual([5]);
    expect(props?.historyIncomplete).toBeUndefined();
  });
});
