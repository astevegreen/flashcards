# Cold boot at 50k reviews (review P5)

Measured on 26 Nov 2026 to settle P5 (`docs/code-review-2026-11-25.md`): every persist wrote the materialized card cache (`cards_cache`), and nothing read it.

## Method

`packages/platform-web/bench/boot.perf.ts`, run with `pnpm bench` (it is not part of `pnpm test`). It builds 55,005 events: 5 decks, 5,000 cards, and 50,000 reviews (10 per card, a day apart). It stores them in `DexieStorage` on fake-indexeddb and times the two boots `apps/web/src/main.tsx` does:

- **Snapshot boot** (every launch after the first): `getLocalSnapshot`, `deserializeCollectionState`, then `getEventsAfterLocalSeq` and `applyEventsWithDiff` for the 200 events saved after the snapshot.
- **Full boot** (first launch, or after the snapshot was dropped): `getAllEvents`, then `applyEvents` on an empty state.

Each figure is the median of 7 rounds after a warm-up. Seven runs on an i7-12700K, Node 26. Other agents' test runs shared the machine, so runs 4 to 7 (on the final code) are noisier:

| Run        | Snapshot + 200-event delta | Full: `applyEvents` | Full: `getAllEvents` (fake-indexeddb) | Full: both |
| ---------- | -------------------------- | ------------------- | ------------------------------------- | ---------- |
| 1          | 114 ms                     | 121 ms              | 233 ms                                | 409 ms     |
| 2          | 116 ms                     | 124 ms              | 236 ms                                | 458 ms     |
| 3          | 125 ms                     | 131 ms              | 240 ms                                | 624 ms     |
| 4          | 205 ms                     | 461 ms              | 656 ms                                | 664 ms     |
| 5          | 150 ms                     | 194 ms              | 268 ms                                | 504 ms     |
| 6          | 149 ms                     | 143 ms              | 292 ms                                | 486 ms     |
| 7          | 410 ms                     | 141 ms              | 261 ms                                | 928 ms     |
| **Median** | **149 ms**                 | **141 ms**          | **261 ms**                            | **504 ms** |

Before the cache was removed, the same bench timed the cache itself (runs 1 to 3): writing all 5,000 rows took 37 to 39 ms, and reading them took 10 ms. The full-boot total swings because of garbage collection after reading 55k rows.

## Threshold and result

The threshold was under about 300 ms on this desktop. Phones run about 3 to 5 times slower, so that is roughly 1.5 s or less on a mid-range phone.

- **The snapshot boot passes: 149 ms median here** (114 to 150 ms in 6 of 7 runs), roughly 0.45 to 0.75 s on a phone.
- **Replay alone passes: 141 ms median.**
- **The no-snapshot boot fails: 504 ms median**, over the 300 ms bar. That is the first launch, or the first after a rebuild drops the snapshot. Most of its extra time is the storage read (261 ms), and fake-indexeddb is only a stand-in for a browser's IndexedDB. This is accepted: the cache could not have shortened it (next point), and every later launch takes the 149 ms snapshot boot.
- **Reading the cache at boot would not help.** It holds only card schedules, so a boot still needs the snapshot or a replay to rebuild notes, decks, review history and stats. The local snapshot already is the materialized state that blueprint §191 describes.

**Decision: stop writing the cache.** Each local edit and each sync pull no longer upserts card rows. A full boot or a sync hydrate no longer rewrites all 5,000 rows. On Capacitor the cache took one bridge call per row.

## Upgrade

- **Web (Dexie):** schema v4 empties `cards_cache` and keeps the store declared. A PWA tab still on an older build opens the v4 database anyway (Dexie retries without a version on a `VersionError`) and still writes there, so dropping the store would break that tab's persists. A later version can drop it with `cards_cache: null`.
- **Capacitor/Tauri (SQLite):** the schema now runs `DROP TABLE IF EXISTS cards_cache`, which drops its index too. An installed app can't run an older build against the same file.

No events, snapshots or settings are touched. The cache rows were derived from events.

## Not measured

- A real browser's IndexedDB, or a phone. The phone figures above are scaled estimates. `pnpm bench:browser` (below) now covers a real Chromium.
- Collections well past 50k reviews. Replay is linear in events, so 200k reviews would take about 0.5 s of replay on this desktop for a full boot only.

## Real-browser bench (`pnpm bench:browser`)

`pnpm bench:browser` (`scripts/bench-browser.mjs`, `tests/bench/`) times the same boots in a real Chromium, so a change to the snapshot format or the storage layer can show its gain in the pull request. It is not part of `pnpm verify`, `pnpm test:e2e` or CI. Set your own `E2E_PORT`: it serves the bench build with `vite preview` on that port.

- **Build:** `.cache/bench-browser/dist` (gitignored), a production build with `VITE_BOOT_BENCH=1`. It keeps the `boot:*` marks of `apps/web/src/main.tsx` and puts the app's storage on `window.__flashBenchStorage`. The plain build drops both: its initial chunk is byte-identical with or without them. `--no-build` reuses the last bench build.
- **Collection:** the shape `pnpm bench` uses (5 decks, 10 reviews per card a day apart), from another device, written through the app's own storage into the page's own `?device=perf` database in Playwright's throwaway profile. 5,000 cards by default (55,005 events); `--cards 20000` for 20k.
- **Boots:** under `Emulation.setCPUThrottlingRate` (`--cpu`, default 4), one warm-up and then `--runs` (default 5) reloads each: **full boot** with the local snapshot deleted first, then **snapshot boot**. It prints each mark in ms since navigation, median (min–max). `reads` is after the storage reads (the snapshot's structured clone included), `state` after hydration, `ready` when the app's first effects ran.
- **Snapshot save:** it rates cards until the app saves its local snapshot (every `localSnapshotEveryEvents(cards)` events, 200 to 2,000: 500 at 5,000 cards, 2,000 at 20,000; `localSnapshotCounter.ts`), and reports the time from that rating's key press to the stored snapshot, and the long tasks in between (the serialize on the rating, then IndexedDB's clone).
- **Output:** the table, and JSON with every run in `.cache/bench-browser/results/` (gitignored).

Baseline on 8 Dec 2026 (`main` at 4884000), i7-12700K, Windows 11, Playwright's Chromium, CPU 4x, 5,000 cards / 50,000 reviews, 5 runs:

| Mark (ms since navigation) | Full boot        | Snapshot boot |
| -------------------------- | ---------------- | ------------- |
| `lock`                     | 133 (127–167)    | 189 (140–205) |
| `reads`                    | 153 (140–184)    | 502 (429–532) |
| `state`                    | 4431 (4218–4843) | 805 (752–841) |
| `ready`                    | 4554 (4310–4937) | 944 (847–963) |
| `reads` → `state`          | 4286 (4051–4689) | 309 (303–374) |

The snapshot save on rating 201 took 1,314 ms from key press to stored, 1,205 ms of it long tasks (the longest 1,076 ms). At `--cards 20000 --runs 3` (220,005 events): full boot `ready` 21.3 s (15.3–23.3), snapshot boot `ready` 5.5 s (5.1–5.8, of which `reads` 2.0 s and hydration 2.9 s), snapshot save 2,203 ms with a 1,799 ms longest task. Other agents shared the machine, so compare medians from runs on the same machine and day.

### Packed snapshot (perf plan item 1b), 24 Dec 2026

Before (`main` at 275bbab) and after, one run after the other on the same 4-core Linux container, CPU 4x, 5,000 cards / 50,000 reviews with uuid review ids, 5 runs each:

| Snapshot boot (ms since navigation) | Before              | After           |
| ----------------------------------- | ------------------- | --------------- |
| `reads`                             | 633 (603–819)       | 502 (487–607)   |
| `state`                             | 1,108 (1,082–1,417) | 788 (754–936)   |
| `ready`                             | 1,305 (1,224–1,636) | 932 (896–1,129) |
| `reads` → `state`                   | 486 (449–635)       | 294 (267–329)   |

Snapshot save: 1,605 → 993 ms from key press to stored, longest task 1,230 → 647 ms. The full boot replays the log either way, and its medians (5,945 and 6,223 ms) sit inside each other's range. The first launch after the update still reads the plain snapshot, then saves it packed.

### Deeper packed snapshot v8 + core perf P5–P7 (perf plan item 6), 26 Dec 2026

Packing `cards` (typed-array columns) and `fieldHlcs` (prefix-grouped + HLC dictionary) alongside `packedReviews` as local snapshot format 8 (`latest-v8`, preserving `latest-v7` and `latest` for rollback), plus P5 (min-heap partial new-card sort in `queue.ts`), P6 (avoid redundant sort/copy during snapshot serialization), and P7 (`compactAppliedEvents` after replay).

Measured back-to-back on the same Windows 11 desktop (Playwright Chromium, CPU 4x), before (`main` at `c9bf1888`) and after:

**5,000 cards / 50,000 reviews (55,005 events, 5 runs):**

| Snapshot boot (ms since navigation) | Before          | After         |
| ----------------------------------- | --------------- | ------------- |
| `reads`                             | 457 (426–650)   | 381 (309–423) |
| `state`                             | 763 (677–895)   | 622 (533–698) |
| `ready`                             | 935 (825–1,000) | 889 (724–924) |
| `reads` → `state`                   | 270 (245–324)   | 241 (225–275) |

Snapshot save (rating 503): **1,064 → 290 ms** from key press to stored (**3.7× faster**), long tasks **984 → 205 ms**, longest single task **622 → 142 ms**. Full boot `ready`: 4,730 (4,415–5,141) → 5,078 (3,835–5,389) ms.

**20,000 cards / 200,000 reviews (220,005 events, 3 runs):**

| Snapshot boot (ms since navigation) | Before              | After             |
| ----------------------------------- | ------------------- | ----------------- |
| `reads`                             | 1,097 (919–1,806)   | 289 (259–791)     |
| `state`                             | 2,618 (2,033–2,947) | 901 (798–1,288)   |
| `ready`                             | 2,963 (2,373–3,270) | 1,093 (996–1,569) |
| `reads` → `state`                   | 1,141 (1,114–1,521) | 538 (498–613)     |

Snapshot save (rating 2001): **2,405 → 1,100 ms** from key press to stored (**2.2× faster**), long tasks **2,328 → 1,033 ms**, longest single task **1,793 → 698 ms**. Full boot `ready`: **19,930 (18,934–21,249) → 13,121 (12,688–13,243) ms**. First launch after upgrading reads `latest-v7` (or `latest`), re-saves under `latest-v8`, and leaves the older keys untouched for rollback safety.
