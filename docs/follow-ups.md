# Follow-ups

Active owner decisions, launch blockers, and remaining backlog/real-device verification items. Completed historical batches (Phase 1–14, Dec 2026 release week, Capacitor 9 upgrade `#363`, local snapshot v8 + P5/P6/P7/`#277` `#368`, and 1.0 launch polish PRs) have been pruned; full history remains in `git log`. For the step-by-step owner release sequence, see [`docs/launch-runbook.md`](./launch-runbook.md).

---

## Owner Decisions Open

- [ ] **Store publisher name for the MSIX (`tauri.microsoftstore.conf.json`) (#292).** Needs the Microsoft Partner Center publisher identity.
- [ ] **Cloud sync that a visitor connected before the web app became the demo keeps running on its own (#335).** `useSyncController` never checks the entitlement; only Sync now and connecting do. Recommend keep: turning it off could strand reviews that had not been uploaded.
- [ ] **App name / package ID / production domain:** `glōssa` is live in app manifests and store copy; `app.flashcards.localfirst` and the production domain stay unchanged until finalized.
- [ ] **A device whose saved history is partly unreadable still lets you study and sync (W03).** Shows a dismissible banner, writes no local snapshot, and offers no rebuild until history is whole. Recommend keep: blocking study would not restore the missing history.
- [ ] **CSV formula guard stays off by default (security audit, 9 Dec).** Turning it on prefixes `'` to `-`, `=`, `+`, `@` (breaking cards like `-ing` or `= equals`). Recommend keep off by default; stays available under "For other apps".
- [ ] **Words row whose notes are all hidden shows "Hidden from study" badge (#298).** Recommend keep; one line in `BrowseScreen.tsx` restores the short form.
- [x] **Review and consolidate tags (owner, 2026-12-29: agreed, as step 6d of the deck map plan below; done 2026-12-30).** The Korean starter deck uses `Topic::`, `Level::` and `POS::` tags (nine parts of speech folded into five), decks people already have are upgraded, and a nested tag shows as "Topic › Food & drink".
- [ ] **The Mandarin starter deck has one tag, so its map is one bubble.** Every word has only `hanzi-common`. Recommend: give it topics the same way as the Korean deck (`scripts/starters/tags.mjs`), with the owner checking the list first.
- [x] **Calmer interface, then a clickable deck map (owner, 2026-12-27: agreed; started 2026-12-29, all seven steps done 2026-12-30, the last in PR #392).** Full plan: [`build-plan-calmer-ui-deck-map.md`](./build-plan-calmer-ui-deck-map.md). Order: quieter study screen, simpler deck rows, settings rows that show their values, then the per-deck topic map, with shared Hanja last. Step 6 makes the map work for any deck (owner, 2026-12-29), then adds the Korean topics with the tag item above.
- [ ] **Suggest topics for a deck without them (owner, 2026-12-29: planned, after the deck map).** The app proposes a topic for each word and you confirm before anything is saved. Needs a design with the owner: an offline word list or AI. See "Later: Suggest topics" in [`build-plan-calmer-ui-deck-map.md`](./build-plan-calmer-ui-deck-map.md).
- [ ] **Owner action: clear the pre-reset Google Drive sync folder before re-linking Cloud Sync** (approved 8 Dec; prevents old test decks from reappearing).

---

## Active Policy Decisions (Reference)

- **Distribution & pricing (Decided 2026-12-13):** Desktop (Windows direct installer & Microsoft Store) ships **free and unlocked**; Mobile (Google Play & Apple App Store) ships free starter tier (starter decks + 1 local deck) with one-time native IAP (`unlock_full`); Hosted web PWA ships as limited demo (`VITE_ENABLE_LICENSE_GATE=true`, held in `PR #335` until desktop is downloadable).
- **CI environments (Decided 2026-12-26, Phase 4; the owner confirmed it the same day, without a required reviewer):** Supersedes the 2026-12-10 plain-secrets decision. The owner still has to create `release`, add the rules and move the secrets (`docs/launch-runbook.md` §1). Release workflows (`release-desktop.yml`, `release-android.yml`) run under GitHub `environment: release` and live deploy workflows (`deploy-web.yml`, `publish-packs.yml` deploy job) run under `environment: deploy`.
- **Dictionaries & content (Decided 2026-11-23 & 2026-11-27):** Share-alike packs (`dict-urimalsam`, `dict-kaikki-ko`) approved as optional attributed downloads; KRDict audio stays out (use device TTS); Korean example sentences from Tatoeba deferred post-launch; commercial Korean–English pack deferred post-launch.
- **Kiwi (Korean sentence analyser) speed and memory test (deferred by the owner, 2026-12-27):** Before any test or build, the owner wants a more thorough comparison of what Kiwi would add over what the app does now. Facts so far and what to compare: `docs/design_blueprint.md`, Future Candidates.
- **Deferred features (waiting for user feedback):** In-app audio recording, multiple collections/profiles on one device, and image import gaps (reporting missing Anki media, downloading Sheets `=IMAGE("https://...")`, Flashcards Deluxe media folder/zip import).

---

## Open Engineering & Perf Follow-ups

- [ ] **A second file imported into a deck is mixed with the first.** Both importers number rows from 0 for each file (`import/csv.ts`, `sources/tabular.ts`), so new words of two lessons take turns in study, and so do the sections of the deck map. Recommend: start a later import after the deck's last word.
- [ ] **Category filters with many tags are slow on large decks.** `matchesCategoryCriterion` (`packages/core/src/study/filter.ts`) normalizes every wanted tag again for each card: "Other cards" on the deck map takes about 336 ms for 20k cards and 300 lessons on a PC (`topic-progress.perf.ts`). Normalize them once per filter and look a card's tags up in a set.
- [ ] **Drop frozen plain `latest` snapshot after v7/v8 rollout:** Once no build older than local snapshot v7/v8 needs rollback support, stop writing the plain `latest` backup at cloud bootstrap and delete it at boot (cuts storage overhead and peak cloud-bootstrap RAM on 20k+ cards; audit note on `#357`).
- [ ] **Page `CapacitorSqliteStorage.getDeviceEventsAfterSeq`** (500 rows per bridge call, matching `getAllEvents`), and time post-restore replay on a 20k-event log before deciding whether to save a snapshot right after restore (W04).
- [ ] **Native chunk reads:** Keep a single file handle open across chunk reads in `platform-capacitor` and `platform-tauri` instead of reopen-per-chunk, and optionally overlap Capacitor snapshot chunk reads if on-device profiling warrants it.
- [ ] **Drop unused `type` and `card_id` indexes on IndexedDB `events`:** Fold into the next real Dexie schema bump (`version(5)`) once the boot reader accepts schema version `>= 50` (avoiding stale-tab fallback).
- [ ] **Pack tooling (`#353`, `check-pack-continuity.mjs`):** Read `cause.errors` in `upstream-fetch.mjs` `describeError`, write `sources.json` after each source instead of only at the end, and optionally pass Cloudflare API credentials into `publish-packs.yml`'s continuity check step if seeding a brand-new empty Pages project.
- [ ] **Switch `microsoft-loopback.ts` from `localhost` to `127.0.0.1`** once `http://127.0.0.1` is registered on the Entra app (review N8).
- [ ] **Workbook zip entries starting with `/`:** Currently refused under §13 zip safety (`#299`); revisit only if a real spreadsheet exporter emits leading slashes.
- [ ] **Sonar & lint suppression burn-down:** 595 baselined entries remain in `eslint-suppressions.json`; tighten incrementally (always use `compareCodeUnits`, never `localeCompare`, per `AGENTS.md`).
- [ ] **Optional / low-priority refactors:** Lazy-load audio stack (~6.7 KB gz, only if bundle headroom tightens — currently ~136 KB / 160 KB); Kotlin/Swift CodeQL in `native.yml`; R8 FSRS-loop & shared SQLite package split; confirm `cap add` on `tar@8` by hand.
- [ ] **Remaining 320 px overflow checks:** Dialogs requiring linked files, an archive, or a cloud sign-in (unlink-decks dialog, archive preview, Drive/Dropbox/OneDrive pickers, Drive file-link panel, Anki import panel, and post-session "Sync my devices" prompt) are not yet checked at 320 px.
- [ ] **Monitor occasional CI flakes:** `apps/web/tests/writer-handoff.test.ts` under heavy local parallel load; `phase4` Markdown e2e under heavy parallel load; rare iOS `xcodebuild` transient failure; the midnight-crossing badge test (#122), whose flake was never reproduced.
- [ ] **OneDrive and Dropbox pickers: test `confirmArchive`** once package links exist there. Today they accept only `.csv`/`.tsv`/`.xlsx`, so a re-link can never archive and the path has no test (#149).
- [ ] **First Gradle Dependabot PRs on the Capacitor project:** `cap sync` rewrites `capacitor.build.gradle` and `capacitor.settings.gradle`, so check that a bump there survives a sync.
- [ ] **agy's audit, known gaps** (Bena-Tracker has them too: fix every copy together): its copy comes from the local `HEAD`, without checking that it is the pull request's commit; the Gemini API fallback (`gemini-api.mjs`, `CONTEXT`) reads the instruction files from the checkout, not the copy; and on a rail pull request, a later push that changes no rail file may use that fallback instead of waiting for agy (`askOnce` in `tools/gemini-audit.mjs`). Also, two rare errors can still carry a folder path into the posted comment: a file error before `askGemini`'s `try`, and git failing in `checkouts` before the main checkout's path is known. An answer that names the material file by its path shows that temp folder's name (the home folder is already `~`), and `askGemini` calls `checkouts` twice where once would do.
- [ ] **"(s)" plurals:** many status lines still say "note(s)" or "deck(s)". Use the `plural` helper; many tests pin the old wording, so do it as its own change.

---

## Real-Device, Store & External-Service Verification

Launch-blocking items are summarized in [`docs/launch-runbook.md`](./launch-runbook.md) §6 and [`docs/onboarding-review.md`](./onboarding-review.md). Detailed real-device checks remaining:

### Mobile & Tablet (Android / iOS)

- [ ] **Galaxy Tab S10 Lite 50k-card cold boot:** Re-measure boot and snapshot-save times on-device now that local snapshot v8 (`#368`) is shipped (`docs/perf-boot-50k.md`).
- [ ] **Phase 14 non-technical tester audit** (`docs/onboarding-review.md`): first card in ≤ 3 taps / ≤ 30 s, second device synced in ≤ 2 min with 1 sign-in.
- [ ] **Device QA session items:** Google/OneDrive/Dropbox sign-ins without dropped permissions (`W22`); Play licence-tester purchase & restore of `unlock_full`; backup restore on a second phone producing a fresh device ID; daily reminder surviving reboot; Gboard double-Enter in Typed mode; `#293` (Android Back on Filter and Import/Export panels); `#294` (tablet bottom safe-area inset, zero document scroll); `#255` dark-mode splash hand-off, starter photos, theme export/import pickers, status-bar colour, the Study header's Edit button wrapping to a second row at 320 px, TalkBack on Study deck picker, and Android soft-keyboard `adjustResize`; Settings › Languages showing and hiding a language's options in the Capacitor app (checked on Windows only).
- [ ] **Capacitor native edges:** `CapacitorSecureStorage` interactive Keychain/Keystore round-trip & token migration; `@capawesome/capacitor-file-picker` `readData: false` `maxBytes` cap; `executeSet(set, true)` SQLite rollback; QR scan + `flashcards://add-device` & picker `state` deep links on unlocked phones; recheck `@capgo/capacitor-social-login` plaintext key allowlists after upgrades.
- [ ] **iOS-specific (waits on Apple Developer account):** App Store Connect privacy manifest check (`PrivacyInfo.xcprivacy`); `WKWebView` `audioSession` / `speechSynthesis` under hardware silent switch; `WKWebView` module Workers under `capacitor://`; JavaScriptCore incremental snapshot parser on a 20k-card collection; `ICloudDocumentsPlugin` (`readFileChunk`, `sizeBeforeDownload`) with dataless placeholders.

### Desktop (Windows / macOS / Linux) & Browsers

- [ ] **Desktop native edges:** One real loopback sign-in per provider (Google, Dropbox, Microsoft Entra — verify `tauri-plugin-http` doesn't send a rejected `Origin` header `AADSTS9002327`); `sql_execute_batch` inside a running Tauri app; `--key-stdin` in a real terminal.
- [ ] **macOS iCloud Drive (`#22`, waits on Apple Developer account):** Entitlements, signing/notarization, `NSFileCoordinator` / `NSMetadataQuery` follow-up, and `.icloud` placeholder timestamps/sizes on a real Mac.
- [ ] **Linux & non-Chromium browsers:** Smoke-test Linux WebKitGTK (`speech-dispatcher`, GStreamer codecs, Secret Service fallback); verify single-writer tab lock (`#100`, `#107`) in Safari and Firefox.
- [ ] **Checks in a browser by hand:** the launch refresh of synced linked decks in a two-device `?device=a` / `?device=b` session (#97); a real screen reader (NVDA, VoiceOver) on the Study count sentence (#121); the panels changed in #129.

### Cloud Providers, Dictionaries & Third-Party Formats

- [ ] **Live cloud services:** Real Google Drive `ifAbsent` race (C23), Drive plain-file Picker MIME filtering & `alt=media` CORS, Google Sheets `prettyPrint=false` / non-ASCII values, real Microsoft Graph / OneDrive upload-session CORS from native WebViews, and real Dropbox App Folder OAuth + linked sources.
- [ ] **Dictionary packs:** Verify `VITE_PACK_CATALOG_URL` against live `flashcards-packs.pages.dev`; time a full KRDict install (54,870 entries) in a real browser; listen on-device to Hanja 음훈 and JMdict kana TTS before switching speaker text (`#138`); monitor Kaikki Korean JSONL deprecation; strip cited-source (`출전`) examples from 우리말샘 once a real NIKL export is obtained.
- [ ] **Real Anki & spreadsheet interop:** Real Anki 23.x/24.x `anki21b` export (and large `.apkg` on a slow phone); importing our exported CSV and two-language `.apkg` into real Anki / AnkiDroid; Excel/Sheets handling of leading `-` (`-(으)ㄴ`) and fullwidth `＝`; non-ASCII filenames in macOS/Drive/CP437 zips.
- [ ] **Minor local chore:** Remove empty untracked `packages\ui\src\utils` in main checkout if still present.
