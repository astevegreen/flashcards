# Performance plan: snapshot, boot, bundle and study hot paths (research, 8 Dec 2026)

A research pass on `origin/main` 4884000, with no product change. It ranks ten build items plus
some smaller ones, with the measurements that justify each, so a build session can start without
redoing the baseline. What is still open is in `docs/follow-ups.md` under "Open Engineering & Perf
Follow-ups". The scripts that produced the numbers are in `docs/perf-plan-2026-12-scripts.md`.

**Status (26 Dec 2026):** items 1 to 8 are built (1 in #280 and #357, 2 in #271, 6 in #368, 7 in
#282; item 5's stall is reduced by the packed snapshot, not gone). Item 9 waits until the bundle
runs short of room, and item 10 is not planned. The text below is the plan as written on 8 Dec.

**How to read the numbers.**

- Timings are Node 26 / V8 on the dev PC (i7-12700K) while other agent sessions were running, so
  they vary by up to 2x between runs. Compare numbers _within_ one run. A 4x-CPU phone is roughly
  3–5x slower.
- `structuredClone` stands in for the IndexedDB read and write: both use the same structured-clone
  algorithm. #255 measured the real read at ~240 ms for 10.5 MB on a 4x CPU.
- Collections are generated: 5 decks, Korean vocab note type (3 fields, 2 tags), one card per note,
  uuidv7 review ids. The owner's real 5k collection is 10.5 MB against 19 MB here, so it has fewer
  reviews per card. Reviews take a smaller share there, but they are still the largest part.

## Baseline measurements

| What                                           | 5k cards, 10 reviews/card             | 20k cards, 10 reviews/card       |
| ---------------------------------------------- | ------------------------------------- | -------------------------------- |
| Snapshot JSON / structured-clone size          | 19.1 MB / 17.6 MB                     | 76.5 MB / 70.7 MB                |
| — `reviewsByCard`                              | 13.1 MB (68.7%)                       | 52.5 MB (68.7%)                  |
| — `fieldHlcs`                                  | 2.4 MB (12.7%)                        | 9.7 MB                           |
| — `cards`                                      | 2.0 MB (10.7%)                        | 8.2 MB                           |
| — `notes`                                      | 1.5 MB (7.9%)                         | 6.1 MB                           |
| `structuredClone` (≈ IDB read or write)        | 115–235 ms                            | ~1,000 ms                        |
| `deserializeCollectionState`                   | 49–134 ms (without reviews: 20–61 ms) | 417 ms (without reviews: 214 ms) |
| `serializeCollectionState`                     | 36–56 ms                              | 227–399 ms                       |
| `pnpm bench` P5 snapshot boot (fake-indexeddb) | 200 ms                                | —                                |

Why 5k cards come to 10–19 MB:

- Each review record is ~260 bytes of JSON for ~40 bytes of information. Every record repeats its
  11 key names and its `card_id` (already the map key), has a 36-char uuid and a 23-char HLC, and is
  a separate object. 50k reviews → 13 MB.
- `fieldHlcs` holds 6 registers per note (`note:<uuid>:field:<name>`, `:source_key`, `:deck_id`,
  `:tags`), each a ~48-char key plus a 23-char HLC. One `NoteUpserted` writes the same HLC into all
  six.
- Note text is only ~8%. JSON overhead and repeated keys are most of the rest.

Bundle (`pnpm size` on 4884000): **159.83 / 160 KB gz** (index 117.96, core-runtime 41.22,
theme-boot 0.41, rolldown runtime 0.23). Sourcemap attribution of the initial JS (gzip shared out by
raw-byte share; `chunk-attr.mjs` in the scripts doc):

| Module group                                                                                                               | KB gz |
| -------------------------------------------------------------------------------------------------------------------------- | ----- |
| react-dom + react + scheduler                                                                                              | 68.1  |
| Dexie (standalone min+gz: 28.9)                                                                                            | 26.9  |
| ts-fsrs                                                                                                                    | 7.5   |
| core `replay.ts`                                                                                                           | 6.9   |
| ui `StudyScreen.tsx`                                                                                                       | 5.3   |
| audio stack (`useAudioController`, `device-speech`, `web-audio-player`, core `audio/tts`, `SpeakerButton`, `sources/hash`) | ~6.7  |
| ui `AppContext.tsx`                                                                                                        | 3.5   |
| core `presets.ts`                                                                                                          | 2.3   |
| everything else (≈90 modules)                                                                                              | ~33   |

Per-rating cost (`rate-path.mts`: 5 decks, 60% of cards reviewed; `buildStudyQueue` runs in
StudyScreen's `useMemo` on every rate, undo and redo):

|                                                       | 5k               | 20k                   |
| ----------------------------------------------------- | ---------------- | --------------------- |
| `applyEventsWithDiff` (1 review)                      | 0.04 ms          | 0.03 ms               |
| `buildStudyQueue`, all decks                          | 3.5 ms           | **35–42 ms**          |
| `buildStudyQueue`, one deck                           | 1.8 ms           | 8–12 ms               |
| `listSuspendedCardIds` (inside every build)           | 0.9 ms           | 5.5–7.7 ms            |
| Library: one `buildStudyQueue` per deck, not memoized | 53 ms (20 decks) | **297 ms (50 decks)** |
| Snapshot every 200 events: serialize (main thread)    | 36 ms            | 227 ms                |

## Suggested order

8 (bench, so later PRs can show gains) → 3 and 4 (quick, independent, core and ui only) → 2
(restores bundle room) → 1a → 1b → 5-interim if 1b slips → 7 → 6.

- Items 3, 4 and 8 touch separate files and can run in parallel.
- Items 1 and 7 both touch `snapshot.ts`, so run them one after the other.
- Item 2 touches `main.tsx`, which 1b also changes, so land 2 first.
- No item needs an owner decision: all are technical.

---

## Ranked build items

### 1. Packed review log, loaded per card on demand (local snapshot format 7): primary

**Evidence.** Reviews are 69% of the snapshot. Packing them alone does not speed boot: building the
50k review objects costs about as much as cloning them. Same run (`pack-fast.mts`): cloning the
reviews as objects took 99 ms against 12 ms packed, but decoding packed into objects took 97 ms
against 38 ms for today's review part of `deserialize`. The boot win comes from **not building
review objects at boot**. Boot needs none of them: card schedules are already in `cards`. Reviews
are read only by:

- `replaySingleCard` for the card just rated or undone (one card's history);
- `collectTodayActivity` for cards with `last_reviewed_at` today;
- stats, backup, export, Check, custom study and filters (lazy screens);
- serialization.

Prototype (`pack-proto.mts` in the scripts doc, a lossless round trip checked by JSON equality):

- Snapshot size **17.6–18.9 → 5.6 MB** (−70%).
- Reviews 11.9 → 2.9 MB. They become typed-array columns (rating, times, tz, duration, FSRS
  version, mode index), uuids packed to 16 bytes, HLCs as wall/counter/device-index, and `card_id`
  is dropped (it is the key).
- `fieldHlcs` 2.4 → 0.54 MB: prefix groups plus an HLC dictionary.
- Cards 1.85 → 0.61 MB: columns.

**Design.**

- `CollectionState.reviewsByCard` becomes a `ReviewLog` class with the Map surface the ~34 existing
  uses rely on (`get`, `set`, `has`, `keys`, `values`, `entries`, `size`).
- The class is backed by the packed columns plus an overlay `Map` of the lists it has decoded or
  changed. `get(cardId)` decodes one card's list (microseconds) into the overlay. Iterating decodes
  everything (only lazy screens and Check do that).
- `reviewIdToCardId` is no longer built at hydration (50k Map inserts). A miss is looked up in the
  packed id column (16-byte compare, or `indexOf` on a joined id string), and the card is found by
  binary search over the per-card prefix sums.
- Serializing copies the packed rows of cards it never decoded unchanged and re-encodes only the
  overlay. The snapshot taken every 200 events then costs O(changed cards) for reviews instead of
  O(all reviews), which also fixes item 5.

**Expected gain.**

- Boot read plus hydrate at 5k: **~230 ms → ~105 ms** (same run: clone of the rest 53 ms + packed
  reviews 12 ms; hydrate without reviews ~40 ms).
- On the #255 phone profile (240 + 160 ms at 4x CPU) that is roughly **−200 to −250 ms of boot**.
- The snapshot write stall drops in proportion (item 5).
- Stored size −50 to −70%, which helps the Capacitor bridge (20 MB of JSON today is 40 sequential
  512K-char bridge calls).

**Format and migration.**

- This is the **local** snapshot only: it never leaves the device, so other devices see no change.
  Cloud snapshots (`sync/codec.ts`) stay in the v6 JSON shape: the packed form is expanded back to
  v6 JSON when a cloud snapshot is uploaded (a rare operation).
- Store v7 under a **new key** in `snapshots` (e.g. `latest-v7`) and leave the old `latest` v6
  record frozen (no Dexie schema bump). An older build after a rollback finds no `reviewsByCard` on a
  v7 record and would crash at `Object.entries(undefined)` (`planColdStart`,
  `apps/web/src/cold-start-replay.ts`), so it must never see one. Reading the frozen v6 record plus
  `getEventsAfterLocalSeq` gives it the right state, because the local log is never pruned (only
  reset or rebuild clears it). Check that once more while building.
- One edge case: a device that _bootstrapped_ on a v7 build has no v6 record, so a downgraded build
  would replay only its partial log. Fix it by writing one v6 record at bootstrap, or accept it and
  document it.
- Capacitor: the typed arrays travel as base64 strings inside the JSON chunks (still ~3x smaller,
  and `JSON.parse` builds strings, not 50k objects).
- Bump `SERIALIZED_STATE_FORMAT_VERSION` only if the shared serializer emits the new shape. The
  cleaner split is a separate `LOCAL_SNAPSHOT_FORMAT` for the packed envelope, so cloud and backup
  formats are untouched.

**Risks.**

- Determinism: hydration must equal a full replay. Packing is lossless; non-canonical records
  (unexpected keys, non-uuid ids, non-canonical HLCs, out-of-range ints) fall back to a raw list, as
  in the prototype.
- Add a fast-check property: serialize → pack → unpack → deserialize equals a direct replay, for
  random logs including undo, deleted decks and typed answers. That also covers the open follow-up
  "convergence test has no delivery order through a snapshot mid-stream".
- Code that mutates the array `get` returned (`applyReviewRecorded` does `list.push` and then `set`)
  works with the overlay.
- `patch.ts` / replay-worker patches copy reviews per card: route them through the class.

**Size.** Two PRs:

- (a) `ReviewLog` class with an in-memory backing only, replacing the Map. A pure refactor with no
  format change. ~250 product lines + ~150 test lines.
- (b) Packed encoding, lazy decode, local v7 record, Dexie and Capacitor adapters, cloud expansion.
  ~450 product lines + ~350 test lines.

**Files.** `packages/core/src/events/{replay,snapshot,snapshot-format,patch}.ts`, new
`packages/core/src/events/review-log.ts`, `packages/platform/src/index.ts` (`LocalSnapshotRecord`),
`packages/platform-web/src/storage/dexie-storage.ts`,
`packages/platform-capacitor/src/storage/sqlite-storage.ts` (chunked snapshot read/write around
lines 375–454), `apps/web/src/main.tsx`, `apps/web/src/cold-start-replay.ts`,
`packages/ui/src/state/AppContext.tsx`, `packages/ui/src/state/syncRunner.ts`,
`packages/platform-web/src/workers/replay.worker.ts`, `packages/ui/src/check/checkRunner.ts`. No
initial-bundle growth is needed: the deserializer is already the lazy `@flash/core/snapshot` chunk.
But `ReviewLog` sits in `replay.ts` (initial), so keep it lean (~1 KB gz) or land item 2 first.

**Review.** High-stakes replay code: agy's high-risk audit applies (`DEEP_PATHS`), and give it a
`/boost`-level review.

### 2. Boot reads without Dexie; Dexie loads lazily (−26 to −29 KB gz initial JS)

**Evidence.**

- Dexie is 26.9 KB gz of the 159.8 KB initial JS (28.9 KB standalone min+gz), and sits there only
  because `DexieStorage` is imported eagerly.
- Before first paint, boot does six reads: sync config, sync cursor, device meta, snapshot, own
  events after seq, and events after local seq. They need only `get` on `kv`/`meta`/`snapshots` and
  two index ranges on `events` (`local_seq`, `[device+seq]`).
- Packs and backups already reach Dexie lazily.

**Design.**

- A ~120-line native IndexedDB boot reader in `platform-web` opens the db **without a version**. If
  `onupgradeneeded` fires (fresh install), it aborts, so the db is not created and boot returns empty
  results.
- It serves those six reads. `DexieStorage` moves behind a dynamic import that boot starts at once
  in parallel, and every write goes through it. The persist queue already makes writes async, so the
  first rating waits at most for that chunk, which is loaded long before.
- No schema is touched: Dexie still owns versions and upgrades. If the db version is below Dexie's
  current one (declared × 10 = 40), the boot reader defers to Dexie, so old installs upgrade as
  today.

**Gain.**

- Initial JS **159.8 → ~133 KB** gz: the budget gets ~27 KB of room back for code that must sit in
  the initial chunk (item 1's `ReviewLog`, study-screen features).
- Also ~10–20 ms less parse/compile before first paint on a phone (an estimate, not measured).

**Size.** ~200 product lines (reader, lazy wiring in `packages/platform-web/src/index.ts` and
`apps/web/src/main.tsx`), ~150 test lines. The reader must give the same answers as Dexie on
fake-indexeddb: run the existing `DexieStorage` read tests against both.

**Risks.**

- Two connections to one db during boot. That is fine in IndexedDB, but a Dexie `versionchange` (an
  upgrade from another tab) must close the reader's connection too.
- The single-writer lock (`writer-lock.ts`) runs before the reads, so no other tab writes while they
  run.

The alternative, a full hand-written IndexedDB `Storage` replacing Dexie for the collection db,
saves the same initial bytes and also keeps Dexie off the boot path entirely. It needs ~400 lines
and has to carry Dexie's v1–v4 upgrades. Not worth the extra risk unless Dexie's lazy chunk turns
out to matter.

### 3. Library screen: memoize and batch the per-deck queues (quick win)

**Evidence.**

- `LibraryScreen.tsx:945` builds `new Map(decks.map(d => buildStudyQueue(state, { deckId })))` in
  the render body, without `useMemo`. Every render of the Library re-runs it: a minute tick, opening
  a panel, typing in a field.
- Each per-deck build still walks **every** card (`collectTodayActivity`, `collectEligibleCards` in
  `packages/core/src/study/queue.ts`) and regex-scans every `fieldHlcs` key
  (`listSuspendedCardIds`, `packages/core/src/events/suspension.ts`).
- Measured: **297 ms per render at 50 decks / 20k cards**, 53 ms at 20 decks / 5k. On a phone that
  is ~1 s per render.

**Fix.**

- (a) `useMemo` on `[state, stateVersion, nowMs, tzOffsetMinutes, decks]`.
- (b) A `buildStudyQueuesByDeck(state, deckIds, opts)` in core that computes the suspended set and
  today's activity once, and walks `state.cardIdsByDeck.get(deckId)` per deck. Today's activity is
  global by design, and raise pools "depend only on the log".

**Gain.** About 300 → ~30–40 ms at 50 decks (estimate: one shared pass plus per-deck work that is
linear in the deck's own cards), and none at all on renders that change nothing.

**Size.** ~80 product lines, ~80 test lines (equality with the per-deck results on random
collections). Turn `rate-path.mts` into a `packages/core/bench/study-queue.perf.ts` bench in the
same PR, so items 3 and 4 show before and after. **Risk:** low.

### 4. Study queue per rating: suspended index, cheaper new-card ordering, deck-scoped walk

**Evidence.** CPU profile of `buildStudyQueue` (all decks, 20k cards):

- `compareSourceOrder` comparator (`packages/core/src/study/card-order.ts:42`) 22% plus
  `selectNewCards` 11%. All new candidates (8k) are sorted with a comparator that does two
  `notes.get` Map lookups per compare, to take 20 per deck.
- `listSuspendedCardIds` 10%: a regex over 120k keys on every build.
- `compareByDue` 7%, `eligibleDeckOf` 7%.

The rebuild runs inside StudyScreen's `useMemo` (`buildScreenQueue`, deps include `state`,
`stateVersion`, `queueStampMs`) on every rate, undo and redo: **35–42 ms at 20k** on the desktop,
against the §8 16 ms rate-transition budget. With one deck active it still walks all 20k cards
(8–12 ms).

**Fix.**

- (a) Precompute each candidate's sort key (`created_order`, layout rank) once and then sort
  (decorate-sort-undecorate, same order).
- (b) Keep a derived `suspendedCardIds` set in `CollectionState`, updated in
  `applySuspensionRegister`, at hydration and in `patch.ts`, or cache it on a suspension-write
  counter.
- (c) With `deckId`, walk `cardIdsByDeck` instead of `state.cards`.

**Gain.** Roughly 40 → ~20 ms all-decks at 20k (from the profile shares), one deck 10 → ~3 ms; 5k:
3.5 → ~2 ms.

**Size.** ~100 product lines, ~100 test lines (fast-check: identical queue to today's for random
collections and filters).

**Risk:** low to moderate. (b) adds a derived index that the worker patch path must keep in step,
and `check/database.ts` should compare it.

**Later, bigger:** update the queue incrementally after a rating (remove the card, re-place it if
due again) instead of rebuilding. That is O(1) per rating, but burying and limit rules make it
riskier. Do it only if a phone still misses the 16 ms after (a)–(c).

### 5. Snapshot write stall during study (every 200 events)

**Evidence.**

- `packages/ui/src/state/AppContext.tsx:465-473` runs `serializeCollectionState` **synchronously
  inside `emitEvents`** (on the rating) whenever 200 events have passed since the last snapshot
  (`LOCAL_SNAPSHOT_EVERY_EVENTS`, `packages/ui/src/state/localSnapshotCounter.ts`).
- The persist job then calls Dexie `put`, which structured-clones the whole snapshot on the main
  thread.
- 5k: ~36–56 ms serialize + ~115–235 ms clone. 20k: ~230–400 ms + ~1,000 ms. That is a visible
  hitch every ~200 ratings, worse on phones.

**Fix.**

- Item 1 removes most of it: reviews pass through packed, and 5.6 MB clones in ~20 ms.
- Interim, ~10 lines: scale `LOCAL_SNAPSHOT_EVERY_EVENTS` with collection size, as the cloud
  snapshot interval does. For example `max(200, cards / 10)`. The boot delta replay of 2,000 reviews
  is ~60 ms on the desktop, so cap it near that.
- Keep the D18 rule (serialize when the write is queued), so moving the serialize into the persist
  job is not a free fix.

### 6. Pack cards and `fieldHlcs` too (follow-on to item 1)

**Evidence.** The prototype shrinks cards 1.85 → 0.61 MB and `fieldHlcs` 2.36 → 0.54 MB.

**Gain.** The boot gain on the web is small: cards must still become objects and the `fieldHlcs`
Map must still be built, so the decode work roughly equals the clone it saves. Most of the value is
the size: 5.6 → ~3.5 MB stored, fewer Capacitor bridge chunks, and a smaller backup `state.json` if
reused.

**Size.** ~200 lines with tests.

**Further option:** keep `fieldHlcs` packed too and decode per entity on demand. It is read only when
events apply and by two whole-map scans (`listSuspendedCardIds`, removed by item 4b, and
`canonicalizeAllTagAddNotes` / `parseTagAddKey` at hydration). Bigger, and only worth it if 20k+
collections are common.

### 7. Hydration: skip the defensive clones when storage owns the snapshot

**Evidence.** `deserializeCollectionState` re-clones every note (`fields`, `tags`, `provenance`),
card (`schedule`) and review, because "the same serialized snapshot can hydrate twice". At boot the
object is a fresh structured clone from IndexedDB that nothing else holds.

**Fix.** Add a `{ owned: true }` option, used only by `main.tsx` boot and the replay worker
(`postMessage` copies too).

**Gain.** An estimated 15–30% of hydration (the non-review part was 20–61 ms at 5k), roughly −10–30
ms on a phone.

**Size.** ~30 lines plus a test that a non-owned hydrate still does not alias. **Risk:** low.

### 8. Real-browser boot benchmark (tooling; do it before items 1 and 2)

**Evidence.**

- `packages/platform-web/bench/boot.perf.ts` uses fake-indexeddb, whose clone and read costs don't
  match Chrome's. The #255 numbers came from a hand profile.
- Without a repeatable real-browser number, items 1, 2 and 7 can't show their gain in the PR.

**Fix.** A Playwright bench, not part of `verify` or `test:e2e`:

- Seed a 5k-card / 50k-review collection in a `?device=perf` database. Writing events straight
  into IndexedDB from `page.evaluate` is how `tests/e2e/auto-backups-large.spec.ts` seeds 80
  reviews per card; reuse that pattern (and `tests/e2e/helpers/stored-cards.ts`). Let the app build
  its local snapshot once, then reload to time a snapshot boot.
- Reload with CDP `Emulation.setCPUThrottlingRate({ rate: 4 })`.
- Read the boot phases. The `boot:*` marks in `apps/web/src/main.tsx` (`start`, `platform`,
  `lock`, `reads`, `state`) exist **only in dev builds** (`import.meta.env.DEV`), and the e2e server
  is `vite preview` of the production build. Either run the bench against `pnpm dev`, or keep the
  marks in production behind a cheap check (they cost a few bytes of initial JS, and the budget has
  ~0.2 KB left), or time from the outside (navigation start → first study card visible, plus a CPU
  profile of the main thread).
- Also time the snapshot-save long task after 200 ratings (item 5), with a `PerformanceObserver`
  on `longtask`.
- Print a small table (median of N reloads) like `docs/perf-boot-50k.md`, and add a
  `pnpm bench:browser` script. Use its own `E2E_PORT` and a separate Playwright config (or project)
  so the normal e2e run never picks it up.

**Size.** ~150 lines in `tests/bench/` plus a script. **Risk:** none (not gating).

### 9. Lazy audio stack (−4 to −6 KB gz initial)

**Evidence.** ~6.7 KB gz of audio code is in the initial JS (`useAudioController` 2.2,
`device-speech` 1.1, `web-audio-player` 1.1, core `audio/tts` 0.9, `SpeakerButton` 0.8,
`sources/hash` 0.65).

**Fix.** Load it at idle after first paint; the speaker button renders statically.

**Risk:** moderate. iOS Safari plays audio only inside the user gesture, so a tap that has to
`await import()` loses the gesture. It needs a preload-at-idle plus a "tap again" fallback, and the
first card's auto-play waits for the chunk.

**Gain.** Only worth it if item 2 is not built.

### 10. (Not recommended now) Preact/compat instead of react-dom (−55 to −60 KB gz)

react-dom is 63 KB gz of the initial JS. Preact/compat would cut ~55 KB, but the app uses React 19
APIs (`createRoot(..., { onUncaughtError })`, `StrictMode`, `lazy`/`Suspense`,
`useSyncExternalStore`), the UI tests use React's act semantics, and the whole UI would need
re-verifying on device. Item 2 gives enough room. Listed so nobody rediscovers it as "free".

---

## Smaller under-the-hood items

- **Unused event indexes.** The `events` store keeps `type` and `card_id` indexes that no product
  query uses (only `hlc`, `local_seq` and `[device+seq]` are queried; the e2e helper
  `tests/e2e/helpers/stored-events.ts` reads the `type` index, so move it to a scan first). Every
  event write keeps both up to date, and `extractCardId` runs per event. Dropping them needs Dexie
  `version(5)`, and the stale-tab note on `cards_cache` (`docs/perf-boot-50k.md`, "Upgrade")
  applies the same way. Small write-speed and disk gain. ~15 lines. Low priority.
- **Full-replay path (no snapshot: first install, import, rebuild).** 646 ms at 50k reviews in the
  bench. Profile: `sha1` / `uuidToBytes` / `encodeUtf8` from `deriveCardId` ≈ 10%. Cache the
  layout-name bytes and reuse a scratch buffer. ~30 lines, maybe −5–10% of a full replay. Low
  priority.
- **Capacitor snapshot chunk reads run one after another** (`sqlite-storage.ts:389`, NOSONAR, one
  bridge call per 512K chars). Item 1 cuts the chunk count ~3x. Overlapping 2–4 reads would help
  further, but only a device measurement can show whether the plugin serializes them anyway. Do it
  after item 1, with an on-device timing.
- **Native chunk reads reopening the file per chunk** (#193/#201). It is now a correctness guard
  (write-once paths only), and the cost is one open per chunk on cloud snapshot reads, which are
  rare. **No payoff; skip.**
- **Sonar suppressions.** 40 `NOSONAR` lines, nearly all S9382 (await in loop), each deliberate:
  backpressure, one media file in memory, bridge limits. No perf item hides there besides the
  Capacitor read above.
- **`DuplicateFinderPanel`** recomputes all groups per change: a known and accepted limitation.
