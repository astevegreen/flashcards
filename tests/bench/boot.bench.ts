import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localSnapshotKeys } from '../../packages/core/src/events/snapshot-version.ts';
import { localSnapshotEveryEvents } from '../../packages/ui/src/state/localSnapshotCounter.ts';
import { buildBenchEvents } from './seed-events.ts';

/**
 * Real-browser boot timings (`pnpm bench:browser`, scripts/bench-browser.mjs sets the env).
 * Seeds a collection into this page's own `?device=perf` database through the app's storage, then
 * reloads under a CPU throttle and reads the `boot:*` marks `apps/web/src/main.tsx` sets in the
 * bench build. Full boot = no local snapshot (first launch, or after a rebuild drops it); snapshot
 * boot = every later launch. Then rates cards until the app saves its local snapshot (every
 * `localSnapshotEveryEvents(cards)` events: 200 to 2,000) and reports the long tasks from that
 * rating's key press to the stored snapshot.
 * Asserts only that the work ran.
 */
const CARDS = Number(process.env['BENCH_CARDS'] ?? 5000);
const REVIEWS_PER_CARD = Number(process.env['BENCH_REVIEWS_PER_CARD'] ?? 10);
const RUNS = Number(process.env['BENCH_RUNS'] ?? 5);
const CPU_RATE = Number(process.env['BENCH_CPU_RATE'] ?? 4);
const OUT_DIR = process.env['BENCH_OUT_DIR'] ?? '.cache/bench-browser/results';
/** Ratings before the app's local snapshot is due: its cadence for this many cards. */
const SNAPSHOT_EVERY = localSnapshotEveryEvents(CARDS);
const MAX_RATINGS = SNAPSHOT_EVERY + 60;
const SEED_CHUNK = 5000;
const MARKS = ['start', 'platform', 'lock', 'reads', 'state', 'ready'] as const;

type Marks = Record<string, number>;

interface BenchStorage {
  dbName?: string;
  appendEvents(events: unknown[]): Promise<void>;
  setLocalSnapshot(record: unknown): Promise<void>;
}

interface BenchWindow {
  __flashBenchStorage?: BenchStorage;
  __benchLongTasks?: [number, number][];
  __benchSnapshotCalled?: number;
  __benchSnapshotSaved?: number;
}

interface Summary {
  median: number;
  min: number;
  max: number;
}

function summarize(values: readonly number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] ?? 0)
      : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return { median, min: sorted[0] ?? 0, max: sorted.at(-1) ?? 0 };
}

/** Waits for boot to finish and returns each `boot:*` mark, in ms since navigation. */
async function readMarks(page: Page): Promise<Marks> {
  await page.waitForFunction(() => performance.getEntriesByName('boot:ready').length > 0, null, {
    timeout: 10 * 60_000,
  });
  return page.evaluate(() =>
    Object.fromEntries(
      performance
        .getEntriesByType('mark')
        .filter((m) => m.name.startsWith('boot:'))
        .map((m) => [m.name.slice(5), m.startTime]),
    ),
  );
}

/**
 * Deletes every local snapshot, or counts the one this build saves, through a second connection to
 * the app's database.
 */
async function snapshotStore(page: Page, op: 'delete' | 'count'): Promise<number> {
  return page.evaluate(
    ({ o, key }) =>
      new Promise<number>((resolve, reject) => {
        const name = (window as BenchWindow).__flashBenchStorage?.dbName ?? 'flashcards-db-perf';
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('snapshots', o === 'delete' ? 'readwrite' : 'readonly');
          const store = tx.objectStore('snapshots');
          const req = o === 'delete' ? store.clear() : store.count(key);
          let result = 0;
          req.onsuccess = () => {
            result = typeof req.result === 'number' ? req.result : 0;
          };
          tx.oncomplete = () => {
            db.close();
            resolve(result);
          };
          tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
        };
      }),
    { o: op, key: localSnapshotKeys()[0] ?? '' },
  );
}

async function bootRuns(page: Page, withSnapshot: boolean): Promise<Marks[]> {
  const runs: Marks[] = [];
  // One warm-up boot first: it compiles the code and settles the service worker.
  for (let i = 0; i <= RUNS; i++) {
    if (withSnapshot) {
      await expect.poll(() => snapshotStore(page, 'count'), { timeout: 120_000 }).toBe(1);
    } else {
      await snapshotStore(page, 'delete');
    }
    await page.reload();
    const marks = await readMarks(page);
    if (i > 0) runs.push(marks);
  }
  return runs;
}

function summarizeRuns(runs: readonly Marks[]): Record<string, Summary> {
  const out: Record<string, Summary> = {};
  for (const name of MARKS) out[name] = summarize(runs.map((r) => r[name] ?? Number.NaN));
  out['reads→state'] = summarize(runs.map((r) => (r['state'] ?? 0) - (r['reads'] ?? 0)));
  return out;
}

interface SaveStall {
  /** 1-based: the rating that took the snapshot. */
  saveRating: number;
  /** From that rating's key press to the snapshot stored. */
  pressToStoredMs: number;
  longestTaskMs: number;
  /** All long tasks in that span: the serialize on the rating, then the IndexedDB clone. */
  longTasksMs: number;
  /** The longest task of every other rating, for comparison. */
  otherRatingsLongestTask: Summary;
}

/** Rates cards until the app saves its local snapshot, watching long tasks. */
async function rateUntilSnapshot(page: Page): Promise<SaveStall> {
  await page.evaluate(() => {
    const w = window as BenchWindow;
    w.__benchLongTasks = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__benchLongTasks?.push([e.startTime, e.duration]);
    }).observe({ type: 'longtask' });
    // The app's own storage object: its snapshot writes come through here.
    const storage = w.__flashBenchStorage;
    if (!storage) throw new Error('no bench storage');
    const save = storage.setLocalSnapshot.bind(storage);
    storage.setLocalSnapshot = async (record) => {
      // The persist queue runs it right after the rating that serialized the snapshot.
      w.__benchSnapshotCalled = performance.now();
      await save(record);
      w.__benchSnapshotSaved = performance.now();
    };
  });
  const card = page.getByTestId('study-card');
  const back = page.getByTestId('card-back');
  const starts: number[] = [];
  const saved = () => page.evaluate(() => (window as BenchWindow).__benchSnapshotSaved);
  while ((await saved()) === undefined) {
    expect(starts.length, 'the snapshot was saved within the ratings').toBeLessThan(MAX_RATINGS);
    await expect(card, `card ${starts.length + 1} to rate`).toBeVisible();
    starts.push(await page.evaluate(() => performance.now()));
    await page.keyboard.press('Space');
    await expect(back).toBeVisible();
    await page.keyboard.press('3');
    await expect(back).toBeHidden();
    if (starts.length >= SNAPSHOT_EVERY) {
      // The write runs after its rating, in the persist queue.
      await expect
        .poll(saved, { timeout: 5000 })
        .not.toBeUndefined()
        .catch(() => undefined);
    }
  }
  const { called, savedAt, tasks } = await page.evaluate(() => {
    const w = window as BenchWindow;
    return {
      called: w.__benchSnapshotCalled ?? 0,
      savedAt: w.__benchSnapshotSaved ?? 0,
      tasks: w.__benchLongTasks ?? [],
    };
  });
  // The rating that took the snapshot: the last key press before the write began.
  const k = starts.findLastIndex((s) => s <= called);
  const from = starts[k] ?? 0;
  const inSpan = tasks.filter(([s]) => s >= from && s <= savedAt);
  // The longest task of every other rating, from its key press to the next one.
  const others = starts
    .map((s, i) => {
      const end = starts[i + 1] ?? Infinity;
      return Math.max(0, ...tasks.filter(([t]) => t >= s && t < end).map(([, d]) => d));
    })
    .filter((_, i) => i !== k);
  return {
    saveRating: k + 1,
    pressToStoredMs: savedAt - from,
    longestTaskMs: Math.max(0, ...inSpan.map(([, d]) => d)),
    longTasksMs: inSpan.reduce((sum, [, d]) => sum + d, 0),
    otherRatingsLongestTask: summarize(others),
  };
}

const fmt = (s: Summary | undefined) =>
  s ? `${s.median.toFixed(0)} (${s.min.toFixed(0)}–${s.max.toFixed(0)})` : '-';

test(`browser boot: ${CARDS} cards, ${REVIEWS_PER_CARD} reviews each, CPU ${CPU_RATE}x`, async ({
  page,
  browser,
}) => {
  await page.goto('/?device=perf');
  await readMarks(page);
  expect(
    await page.evaluate(() => typeof (window as BenchWindow).__flashBenchStorage),
    'the bench build (VITE_BOOT_BENCH=1) exposes the storage',
  ).toBe('object');

  const events = buildBenchEvents(CARDS, REVIEWS_PER_CARD);
  for (let i = 0; i < events.length; i += SEED_CHUNK) {
    await page.evaluate(
      async (chunk) => {
        await (window as BenchWindow).__flashBenchStorage?.appendEvents(chunk);
      },
      events.slice(i, i + SEED_CHUNK),
    );
  }

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });

  const fullRuns = await bootRuns(page, false);
  const snapshotRuns = await bootRuns(page, true);
  const save = await rateUntilSnapshot(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  const full = summarizeRuns(fullRuns);
  const snapshot = summarizeRuns(snapshotRuns);
  const rows = [...MARKS, 'reads→state'].map(
    (name) =>
      `| ${name.padEnd(11)} | ${fmt(full[name]).padEnd(20)} | ${fmt(snapshot[name]).padEnd(20)} |`,
  );
  const reviews = events.filter((e) => e.type === 'ReviewRecorded').length;
  console.log(
    [
      '',
      `Browser boot, ${CARDS} cards / ${reviews} reviews (${events.length} events), CPU ${CPU_RATE}x, ${RUNS} runs`,
      'ms since navigation, median (min–max)',
      '| mark        | full boot            | snapshot boot        |',
      '| ----------- | -------------------- | -------------------- |',
      ...rows,
      '',
      `Snapshot save (rating ${save.saveRating}): key press to stored ${save.pressToStoredMs.toFixed(0)} ms, ` +
        `long tasks ${save.longTasksMs.toFixed(0)} ms (longest ${save.longestTaskMs.toFixed(0)} ms); ` +
        `other ratings' longest task ${fmt(save.otherRatingsLongestTask)} ms`,
      '',
    ].join('\n'),
  );

  mkdirSync(OUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(OUT_DIR, `browser-boot-${CARDS}-${stamp}.json`);
  const result = {
    date: new Date().toISOString(),
    browser: browser.version(),
    cards: CARDS,
    reviews,
    events: events.length,
    cpuRate: CPU_RATE,
    runs: RUNS,
    full: { summary: full, runs: fullRuns },
    snapshot: { summary: snapshot, runs: snapshotRuns },
    snapshotSave: save,
  };
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Wrote ${file}`);
  expect(fullRuns).toHaveLength(RUNS);
});
