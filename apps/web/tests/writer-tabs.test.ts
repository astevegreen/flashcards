import 'fake-indexeddb/auto';
import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  holdWriter,
  holdWriterLock,
  waitUpTo,
  type HandoffModule,
  type WriterLocks,
  type WriterMessage,
} from '../src/writer-lock.ts';
import { BLOCKED_MESSAGE } from '../src/writer-handoff.ts';
import { fakeLocks } from './helpers/fake-locks.ts';
import { fakeWindow } from './helpers/fake-window.ts';

/** Tabs of one browser profile, in one process: shared locks, real BroadcastChannels. */

let count = 0;
const freshName = () => `flashcards-db-tabs${++count}`;
const realChunk = () => import('../src/other-tab.tsx');
const chunkGone = () => Promise.reject(new Error('chunk gone'));

// Load (and transform) the handoff chunk once before any test: inside a test its first import took seconds on a
// loaded machine, longer than the waits below, which time the lock protocol rather than the module loader.
beforeAll(async () => {
  await realChunk();
}, 60_000);

/**
 * vi.waitFor with 3 s instead of its 1 s default, for the waits that only need something to happen eventually:
 * the writer answers on a 500 ms timer, and a loaded event loop can stretch two of them past 1 s. Waits that time
 * the protocol (an answer "at once") keep their own short timeout.
 */
const eventually = (check: () => void) => vi.waitFor(check, { timeout: 3000 });

interface TabOptions {
  load?: () => Promise<HandoffModule>;
  whenSaved?: () => Promise<void>;
  booted?: Promise<void>;
  storage?: { close: () => void };
}

function openTab(locks: WriterLocks, name: string, options: TabOptions = {}) {
  const { win, reload } = fakeWindow();
  const storage = options.storage ?? { close: vi.fn() };
  const events: string[] = [];
  let onUse: (() => void) | undefined;
  const ready = holdWriter({
    locks,
    name,
    storage,
    win,
    load: options.load ?? realChunk,
    render: (node) => {
      events.push('render');
      onUse = (node as ReactElement<{ onUse: () => void }>).props.onUse;
    },
    whenSaved: options.whenSaved ?? (async () => undefined),
    booted: options.booted ?? Promise.resolve(),
  });
  let holds = false;
  void ready.then(() => {
    holds = true;
    events.push('held');
  });
  return {
    reload,
    storage,
    events,
    holds: () => holds,
    waiting: () => onUse !== undefined,
    useHere: () => onUse?.(),
  };
}

/** Another tab asking for the lock; returns the writer's answers seen so far. */
function ask(name: string): { answers: () => number; close: () => void } {
  const channel = new BroadcastChannel(`${name}:writer`);
  let answers = 0;
  channel.onmessage = (e: MessageEvent<WriterMessage>) => {
    if ('yielding' in e.data) answers++;
  };
  const take: WriterMessage = { take: 'other tab' };
  channel.postMessage(take);
  return { answers: () => answers, close: () => channel.close() };
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls `check` on the real `setTimeout` for up to 3 s. Unlike `vi.waitFor`, it never advances
 * fake timers, so with `setInterval` faked a passing check can't come from the writer's timer.
 */
async function untilReal(check: () => boolean): Promise<void> {
  let waited = 0;
  while (!check()) {
    if (waited >= 3000) throw new Error('condition not met within 3 s');
    await tick(10);
    waited += 10;
  }
}

describe('holdWriter', () => {
  it('answers "yielding" at once, before the handoff chunk has loaded', async () => {
    const { locks } = fakeLocks();
    const name = freshName();
    const writer = openTab(locks, name, { load: () => new Promise<never>(() => undefined) });
    await eventually(() => expect(writer.holds()).toBe(true));
    // With the writer's 500 ms answer timer under test control, an answer that arrives before the
    // timer is advanced can only be the immediate one. A real-time window (200 ms) for "at once"
    // timed out on a loaded machine.
    vi.useFakeTimers({ toFake: ['setInterval'] });

    const asking = ask(name);
    try {
      await untilReal(() => asking.answers() === 1);
      // ...and keeps answering on its timer, so the asking tab doesn't steal while the chunk loads.
      vi.advanceTimersByTime(500);
      await untilReal(() => asking.answers() === 2);
      await tick(50);
      expect(asking.answers()).toBe(2);
    } finally {
      vi.useRealTimers();
      asking.close();
    }
  });

  it('answers every repeated request, even when its timers are throttled (a hidden tab)', async () => {
    const { locks } = fakeLocks();
    const name = freshName();
    const writer = openTab(locks, name, { load: () => new Promise<never>(() => undefined) });
    await eventually(() => expect(writer.holds()).toBe(true));
    // The writer's 500 ms answer timer never fires from here on.
    vi.useFakeTimers({ toFake: ['setInterval'] });
    const channel = new BroadcastChannel(`${name}:writer`);
    let answers = 0;
    channel.onmessage = (e: MessageEvent<WriterMessage>) => {
      if ('yielding' in e.data) answers++;
    };
    const take: WriterMessage = { take: 'other tab' };
    try {
      for (let i = 1; i <= 3; i++) {
        channel.postMessage(take);
        // Not vi.waitFor: it advances fake timers while polling, so on a loaded machine the
        // writer's interval would fire and answer too.
        await untilReal(() => answers >= i);
        expect(answers).toBe(i);
      }
      await tick(100);
      expect(answers).toBe(3);
    } finally {
      vi.useRealTimers();
      channel.close();
    }
  });

  it('a handoff whose chunk fails to load saves queued writes, then stops and releases', async () => {
    const { locks } = fakeLocks();
    const name = freshName();
    let saveQueued: () => void = () => undefined;
    const queuedWrite = new Promise<void>((r) => {
      saveQueued = r;
    });
    const writer = openTab(locks, name, { load: chunkGone, whenSaved: () => queuedWrite });
    await eventually(() => expect(writer.holds()).toBe(true));

    ask(name).close();
    await tick(100);
    // The rating already on screen is still being saved: nothing stopped yet.
    expect(writer.reload).not.toHaveBeenCalled();
    expect(writer.storage.close).not.toHaveBeenCalled();

    saveQueued();

    await eventually(() => expect(writer.reload).toHaveBeenCalledTimes(1));
    expect(writer.storage.close).toHaveBeenCalled();
    expect(await holdWriterLock(locks, name, waitUpTo(500), vi.fn())).not.toBeNull();
  });

  it('a take-over request during boot is honoured only once boot has finished', async () => {
    const { locks } = fakeLocks();
    const name = freshName();
    let finishBoot: () => void = () => undefined;
    const booted = new Promise<void>((r) => {
      finishBoot = r;
    });
    // Boot writes the device meta, seeds samples and migrates before the app mounts.
    const storage = { close: vi.fn(), setDeviceMeta: vi.fn(async () => undefined) };
    const writer = openTab(locks, name, { booted, storage });
    await eventually(() => expect(writer.holds()).toBe(true));

    const asking = ask(name);
    try {
      // Answered at once, so the asking tab waits instead of stealing...
      await vi.waitFor(() => expect(asking.answers()).toBeGreaterThan(0));
      await tick(100);
      // ...while boot's writes still land.
      await expect(storage.setDeviceMeta()).resolves.toBeUndefined();
      expect(writer.reload).not.toHaveBeenCalled();

      finishBoot();

      await eventually(() => expect(writer.reload).toHaveBeenCalledTimes(1));
      await expect(storage.setDeviceMeta()).rejects.toThrow(BLOCKED_MESSAGE);
      expect(await holdWriterLock(locks, name, waitUpTo(500), vi.fn())).not.toBeNull();
    } finally {
      asking.close();
    }
  });

  it('a stolen lock stops writing at once and reloads, without loading any chunk', async () => {
    const { locks } = fakeLocks();
    const name = freshName();
    const load = vi.fn(chunkGone);
    const writer = openTab(locks, name, { load });
    await eventually(() => expect(writer.holds()).toBe(true));

    await holdWriterLock(locks, name, { steal: true }, vi.fn());

    await eventually(() => expect(writer.reload).toHaveBeenCalledTimes(1));
    expect(writer.storage.close).toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('a waiting tab takes over by itself when the writer closes', async () => {
    const { locks, stats } = fakeLocks();
    const name = freshName();
    const release = await holdWriterLock(locks, name, waitUpTo(10), vi.fn());
    const waiting = openTab(locks, name);
    await eventually(() => expect(waiting.waiting()).toBe(true));
    expect(waiting.holds()).toBe(false);

    release?.(); // the writer tab closes

    await eventually(() => expect(waiting.holds()).toBe(true));
    expect(stats.steals).toBe(0);
  });

  it('never renders the waiting screen once the lock is held', async () => {
    const { locks } = fakeLocks();
    const name = freshName();
    const release = await holdWriterLock(locks, name, waitUpTo(10), vi.fn());
    // The writer closes while this tab's screen chunk is still loading.
    let finishLoading: () => void = () => undefined;
    const loading = new Promise<void>((r) => {
      finishLoading = r;
    });
    const waiting = openTab(locks, name, { load: () => loading.then(realChunk) });
    await tick(600); // past the first 500 ms try
    release?.();
    finishLoading();

    await eventually(() => expect(waiting.holds()).toBe(true));
    await tick(50);
    expect(waiting.events).toEqual(['render', 'held']);
  });

  it('without the screen chunk, a waiting tab still takes over when the writer closes', async () => {
    const { locks, stats } = fakeLocks();
    const name = freshName();
    const release = await holdWriterLock(locks, name, waitUpTo(10), vi.fn());
    const waiting = openTab(locks, name, { load: chunkGone });
    await tick(600);
    expect(waiting.holds()).toBe(false);

    release?.();

    await eventually(() => expect(waiting.holds()).toBe(true));
    expect(waiting.events).toEqual(['held']);
    expect(stats.steals).toBe(0);
  });

  it('"Use here instead" hands over; the new writer never hands the lock to itself', async () => {
    const { locks, stats } = fakeLocks();
    const name = freshName();
    const first = openTab(locks, name);
    await eventually(() => expect(first.holds()).toBe(true));
    const second = openTab(locks, name);
    await eventually(() => expect(second.waiting()).toBe(true));

    second.useHere();

    await eventually(() => expect(second.holds()).toBe(true));
    expect(first.reload).toHaveBeenCalledTimes(1);
    // Its own requests, still in flight when it won, are ignored.
    await tick(1200);
    expect(second.reload).not.toHaveBeenCalled();
    expect(stats.steals).toBe(0);
  });

  it('two waiting tabs both asking: the lock moves on, and no live writer is stolen from', async () => {
    const { locks, stats } = fakeLocks();
    const name = freshName();
    const first = openTab(locks, name);
    await eventually(() => expect(first.holds()).toBe(true));
    const second = openTab(locks, name);
    const third = openTab(locks, name);
    await eventually(() => expect(second.waiting() && third.waiting()).toBe(true));

    second.useHere();
    third.useHere();

    // The second tab's waiting request was first in line; it takes over, hears the third tab's
    // repeated request and hands over again.
    await vi.waitFor(() => expect(third.holds()).toBe(true), { timeout: 4000 });
    expect(first.reload).toHaveBeenCalledTimes(1);
    expect(second.reload).toHaveBeenCalledTimes(1);
    expect(stats.steals).toBe(0);
  });
});
