# Follow-ups

Open items left after the Phase 14 batch (Streams A–D, 2026-11-22). The owner's decisions of 2026-11-22 are recorded below; items marked **To build** are approved work. Tick an item off, or delete it, once it is resolved. Product decisions belong to the owner. Until one is made, the shipped default is the least-committal, reversible option described here. Decision lists hold only what needs the owner (design, scope, money, identity, deleting data), each with a recommendation; a technical default an agent picks is recorded in its pull request.

## Pipeline speedups (merge-latency items A, C, E, F, H; owner, 4 Dec 2026)

- [x] **A, C, E, F, H landed in #245.** The CI round on #245 took 8 min 25 s, down from 12-13 min: `checks` and `e2e` now run in parallel. Pre-push runs fast checks on the branch's changes (15-35 s here, down from 4+ min). agy's unavailability no longer holds non-rail PRs (since 22 Dec 2026, a high-risk one gets a second reviewer instead). A `merge` with notes merges. Docs-only PRs skip the heavy CI jobs.
- [x] **Pre-push gaps agy noted on #245** (minor; CI's full `pnpm verify` catches both): Done in 084fb24 (9 Dec): the hook passes `--no-renames` and maps a changed tool helper or `scripts/*.mjs` to the tests that import it.
  - The diff in `.githooks/pre-push` doesn't pass `--no-renames`, so a file moved out of a package doesn't typecheck the package it left.
  - `toolTests` in `tools/hooks/push-check.mjs` runs only the test beside a changed tool script, so changing a shared helper (`tools/gemini/rails.mjs`) doesn't run `tools/gemini-audit.test.mjs`.
  - Changed `scripts/*.mjs` get no tool test either.

## Owner decisions open

Questions waiting for the owner, each with a recommendation and its PR.

- Open, the owner is working on them: the app name and package ID, and the production domain (under 9 Dec below). The 8 Dec answers are below that.

- [x] **Release builds require the licence gate by default (`VITE_ENABLE_LICENSE_GATE`) (#287).** Superseded 13 Dec (below): mobile (Play / App Store) and hosted web demo run with `VITE_ENABLE_LICENSE_GATE=true`; desktop builds (Microsoft Store and direct installer) ship free and unlocked (`VITE_ENABLE_LICENSE_GATE` unset/false).
- [x] **The Microsoft Store build has no unlock path yet (#287, #292).** Decided 12 Dec: licence keys; superseded 13 Dec (below): desktop (both Microsoft Store and direct installer) ships free and unlocked.
- [ ] **Store publisher name for the MSIX (`tauri.microsoftstore.conf.json`) (#292).** Needs the Partner Center publisher identity.
- [x] **Play Data safety, target audience and content rating (#288).** Recommend Data safety no/no (no data collected or shared), target audience 13+, profanity "No"; then fill the `[OWNER: ...]` placeholders in `docs/legal` and `docs/store`. Decided 12 Dec: as recommended (below).
- [ ] **Make the live website the limited demo (#335, `held`).** Owner, 15 Dec: wait until the desktop app can be downloaded. Its wording for the demo (in the PR description) is **not approved yet**: the owner chose to wait and did not comment on the text, so ask again before merging. The desktop wording was approved on 16 Dec and shipped on its own. Recommend the wording as written.
- [ ] **A device whose saved history is partly unreadable still lets you study and sync (12–15 Dec push, W03).** It shows a banner, writes no local snapshot and offers no rebuild until the history is whole again. Recommend keep: blocking study would not bring the history back.
- [x] **A package refresh leaves a deck you deleted deleted (#289).** Matches #278. Recommend keep. Decided 2026-12-16: keep (Option 1, ticked on the Notion decision card); no change needed.
- [ ] **Reminder-after-reboot check on the device needs the owner to allow notifications once** (Settings → Study → Daily study reminder); then rerun the adb reboot check (device QA, 9 Dec). Scheduled for the device session on Tue 15 Dec (decided 12 Dec, below).
- [x] **A phone's "first session" is the first app session with no reviews in the collection (#277).** A device that has studied, synced or imported review history never counts as first; opening Study and rating nothing shows the swipe guide again next launch, until dismissed. Recommend keep. Decided 2026-12-16: keep (Option 1, ticked on the Notion decision card); no change needed.
- [x] **Files linked before #278 split into one deck per sheet on their next refresh (#278).** Recommend keep; the alternative is a setting. Decided 2026-12-16: keep (Option 1, ticked on the Notion decision card); no change needed.
- [x] **Relinking a cloud file doesn't restore a sheet deck that was archived (#278);** you restore it in Decks first, as before. Recommend keep. Decided 2026-12-16: keep (Option 1, ticked on the Notion decision card); no change needed.
- [x] **Leaving Study before "All caught up" skips that session's sync prompt (#275);** it waits for a later app run, and the swipe guide or language offer may take that session. Recommend keep. Decided 2026-12-16: keep (Option 1, ticked on the Notion decision card); no change needed.
- [ ] **The CSV formula guard stays off by default (security audit, 9 Dec).** Turning it on prefixes `'` to cells starting with `-`, `=`, `+` or `@`, which breaks round-tripping cards like "-ing" or "= equals". Recommend keep it off; it stays available under "For other apps".
- [x] **The hosted PWA deploy check runs with `--personal` unless the licence gate is on (#300).** Superseded 13 Dec (below): the hosted web app ships in demo / free-tier mode (`VITE_ENABLE_LICENSE_GATE=true`, starter decks + 1 deck, no cloud sync). The site does deploy on every push to main (seen 14 Dec), unlocked until the demo PR below lands.
- [x] **Allow `pnpm build:e2e` in `.claude/settings.json` (#300).** The e2e build is now its own script; the settings file is the owner's. Recommend allowing it. Decided 12 Dec: yes, after #300 (below).
- [ ] **A Words row whose notes are all hidden now shows the longer "Hidden from study" badge (#298).** Recommend keep; one line in `BrowseScreen.tsx` brings back the short form.

### Decided 2026-12-13 (owner in chat)

Owner, 13 Dec: desktop ships free and unlocked; mobile stores keep the one-time IAP unlock; hosted web stays limited to a demo / free tier. Supersedes the 12 Dec web/desktop merchant-of-record & licence-key plan and the 9 Dec PC distribution order note.

- [x] **Free desktop (Windows — Microsoft Store and direct installer):** Both Windows channels ship completely free and unlocked (`VITE_ENABLE_LICENSE_GATE` unset/false; unlimited decks and cloud sync, no licence keys, no merchant-of-record checkout, no Lemon Squeezy / Paddle). Shoot for both Microsoft Store and direct installer; either channel can be dropped later if maintenance is too annoying.
- [x] **Paid mobile stores only (Google Play and Apple App Store):** Free tier (1 local deck of your own + starter decks, no cloud sync) + one-time native IAP unlock (`unlock_full`, Play Billing / StoreKit 2), per store.
- [x] **Hosted web app (PWA) stays demo / free tier:** `VITE_ENABLE_LICENSE_GATE=true` with no purchase or key-entry path (starter decks + 1 local deck, no cloud sync), so visitors can try the app in a browser without undercutting mobile sales.
- [ ] **To build (follow-up code/workflow alignment):**
  - [x] `.github/workflows/release-desktop.yml` and `scripts/check-release-env.mjs` (done 15 Dec): desktop builds ship unlocked with no licence settings, and the check refuses a gated one. `--target web` now expects the gate on and no licence key.
  - [x] Desktop Settings says "Desktop edition — free" instead of "Personal / Family Build (Unlocked)" (owner, 16 Dec: split from #335 and merged first, so the first desktop download has it).
  - Update `.github/workflows/deploy-web.yml` and `scripts/check-release-env.mjs --target web` (plus web Settings UI copy) for demo / free-tier mode (`VITE_ENABLE_LICENSE_GATE=true` with no key-entry or checkout prompt, pointing visitors to the free desktop app or mobile stores).

### Decided 2026-12-12 (owner in chat)

Owner, 12 Dec, approving every recommendation in the 12–15 Dec improvement plan: "Re-write the prompt with my approval of all your recommendations". The plan's work items are built in batch PRs from 12 Dec; each one is ticked here when it merges.

- [x] **Capacitor 9 this week,** with Android 8.0 (API 26) and iOS 16 as the minimums. One hand-built PR (#322) replaced #309–#312. #236 (Gradle 9.9) was separate and landed on its own: `main` stayed on Gradle 9.8.2 until then.
- [x] **Fix the package ID now,** before the first Play upload. Play Data safety as recommended: no data collected or shared, target audience 13+, profanity "No". Still owed by the owner: the app name and the package ID.
- [x] **Publish the dictionary packs this weekend.** Done 13 Dec: the Pages project `flashcards-packs`, the variable and the two Cloudflare secrets exist, the `manual-sources` release holds the KRDict and Kaikki exports, and `publish-packs.yml` deployed all eight packs (run 49141439593). Still owed by the owner: the secret `VITE_PACK_CATALOG_URL` (`https://flashcards-packs.pages.dev/packs/packs.json`), which the release check requires and the app needs to offer the downloads.
- [x] **Web and desktop purchase flow:** _(Superseded 13 Dec — desktop is now free and unlocked, hosted web is demo/free-tier only, and mobile uses native Play/App Store IAP only; no Lemon Squeezy / Paddle checkout or Ed25519 key issuance needed.)_ Originally approved 12 Dec: a merchant-of-record checkout, one one-time price, and a licence key pair.
- [x] **Korean conjugation: go, on the smallest slice:** 해요체 and 합쇼체; present, past and future; the common irregulars; a lazy-loaded table view. It comes after the pack's forms show (FT-10).
- [x] **Three features beyond the blueprint, all yes:** look a word up from the study card (the card's more-menu and a sheet); a daily goal that counts cards, off by default; a read-only card info panel.
- [x] **A linked CSV refresh confirms whenever it would archive any notes,** as packages and Sheet tabs already do.
- [x] **#300 and #301 wait for agy,** with no waiver.
- [x] **Allow `pnpm build:e2e` in `.claude/settings.json`** once #300 merges, as its own small PR that quotes the owner's words.
- [x] **Windows, all three yes:** _(Superseded 13 Dec on licence keys — Windows now ships free and unlocked on both Microsoft Store and direct installer.)_ Sign with Azure Artifact Signing; an agent dispatches `release-desktop` once as a dry run, then deletes the draft release it creates.
- [x] **Device QA and testers, yes:** a 30-minute device session with the owner on Tue 15 Dec afternoon (Pixel 9 Pro and Galaxy Tab): sign-in, a licence-tester purchase, a restore from backup, notifications allowed then the reminder-after-reboot check, and Gboard's double Enter. The owner sends the tester recruiting note in `docs/onboarding-review.md`.

### Decided 2026-12-10 (owner in chat)

- [x] **Release and deploy secrets stay plain repository secrets (security audit, 9 Dec).** Owner, 10 Dec: "Leave them as is." Any workflow on any branch can read them; the recommendation was protected `release` (v* tags, owner as reviewer) and `deploy` (`main`) environments. Revisit if a collaborator or outside contributor gets write access.

### Decided 2026-12-09 (owner in chat)

- [x] **Free tier: one deck.** Owner, 9 Dec: "Let's ship with one free deck, then a one-time unlock." Built in `feat/release-foundation` (`FREE_TIER_MAX_DECKS = 1`; the licence badge, the limit message, the store listing, `docs/licensing.md` and the blueprint say so).
- [x] **Starter decks do not count toward the free deck.** Built in `feat/release-foundation`: `freeTierDeckCount` in `@flash/core/license` leaves out every deck whose source still carries the starter marker (`package_id` `flash-starter:…`), however much the user edited it; relinking a starter deck to another source makes it the user's own deck. Archived and deleted decks still don't count.
- [ ] **Still open, the owner is working on them:** the app name and package ID (`app.flashcards.localfirst` is not renamed anywhere until then) and the production domain (none is hard-coded; URLs stay in config/env).
- [x] **PC distribution:** Decided 13 Dec (above): ship both Microsoft Store and direct installer, free and unlocked (can drop one later if maintenance is not worth it). The release work builds for both (`pnpm release:check-env --target desktop` and `--target desktop-store`).

### Decided 2026-12-08 (owner in chat)

Owner, 8 Dec: "I approve your recommendations for items 1-14. Let's keep 15 deferred for now. For 16-27 I approve your recommendations except 21-- let's leave just icons for narrow widths." **To build** items are approved work for the next batches; tick each once merged.

Kept as shipped:

- [x] **"Mark reviewed" is now "Mark checked" (#255).** Kept.
- [x] **Starter photos (#255): cat (고양이), dog (개) and banana (바나나)** in the Korean Starter deck, CC0 photos from Wikimedia Commons. Kept.
- [x] **Empty collection card (#250):** "No decks yet" with "Create a deck". Kept.
- [x] **Create as a tab beside Import and Export (#250).** Kept.
- [x] **Device-language hiding (#250),** for any device language. Kept.
- [x] **Per-deck folder select says to make or rename folders in Settings (#250).** Kept.
- [x] **No Undo on the duplicates archive (#250);** notes are restored from Archived. Kept.
- [x] **Suggested set name format "deck · tags · preset" (#251).** Kept.
- [x] **Changing the column mapping later covers only the first tab (#252).** Left until someone asks.
- [x] **Pages-viewer warnings (#147).** Left until Pages gets its own warning display.
- [x] **Tauri licence keys off by default (#157).** Kept; set the flag (and reword the keys-off message) in the direct-download release build when one exists.

Approved work and owner actions:

- [x] **To build: Excel files linked (not imported) get one deck per sheet (#252),** as imports do. In progress (round 2 of the 8 Dec batch). The same work makes a still-linked Sheet skip a deleted deck until it is linked again (#260 fallout; an agent's technical fix, not an owner decision). Done in #278 (9 Dec).
- [ ] **Owner action: clear the Google Drive sync folder before re-linking Cloud Sync (deleting data).** Approved as recommended. The folder still holds the pre-reset collection, so re-linking Cloud Sync to it would bring the old decks back. The owner clears it, or tells an agent to, before re-linking.
- [x] **To build: words on the Study count chips on touch devices** ("3 new · 5 learning · 12 due"), where the hover tooltip never shows; fine-pointer devices keep the coloured numbers with the tooltip. Done in #275 (9 Dec).
- [x] **Image import gaps** stay deferred (owner, 8 Dec); see the backlog under the 6 Dec batch.
- [x] **To build, UX review (4 Dec), as recommended:** Built 9 Dec in #273-#277: one ask per session, plain words, the phone header, Settings sections, the dictionary empty state, "More options", Hide from study, the Reveal more hint, Stats wording and the locked-language reason; the Words toolbar labels in #284.
  - After a session, at most one ask, in the order sync prompt, swipe guide, language offer; the "caught up" toast waits until the ask is closed.
  - First-run screens use plain words (FSRS → "smart scheduling", layouts → "card types", reveal steps → "hints", Linked Sources → "Linked files"); the technical terms stay in Advanced with a short "?" explainer.
  - Phone Study header: below 400 px, Edit moves into the ⋯ menu.
  - Settings in collapsible sections (Study, Appearance, Sync & devices, Languages & audio, Your data, Advanced, About & legal) with a short jump list at the top; no sub-pages.
  - The dictionary's empty state offers "Install the Korean dictionary (size)" in place.
  - Deck options: the basics (daily limits, study direction, card order) visible, the rest under a collapsed "More options".
  - Study "Filter": confirm #255 fixed the label (Filter now covers tags and states) and close it. Confirmed fixed by #255 (9 Dec).
  - Words: "Suspend" becomes "Hide from study", and the toolbar's icons get text labels.
  - "Reveal more": a one-line hint under it the first time ("Shows the next part of the card").
  - A language that can't be unticked keeps its box ticked with a short reason beside it ("has 3 decks"), not a dimmed control.
  - Stats: retention → "remembered", stability → "memory strength", lapses → "times forgotten"; the precise term in a tooltip.
  - Bugs, no decision needed: the Courses card layout on phones, landscape phone study card alignment, the Import screen's empty space, and the 320 px cosmetic issues (dictionary `keep-all`, the Words filters' alignment), all built (#275, #276, #281).
- [x] **Bottom navigation labels: not built.** Owner, 8 Dec: icons only on narrow widths stays.

### Decided 2026-12-04 (UX batch, #229–#233)

Owner in chat, 4 Dec, answering all 12: "Approve all recommended." Eleven are kept as shipped; the auto-on item was built in the follow-up PR.

- [x] **Where a hand-added card goes (#229, Add card).** Shipped: the end of the deck's new-card queue, as in Anki. Kept.
- [x] **What "Required" means when adding a card (#229).** Shipped: the fields on the front of the deck's enabled layouts (marked \*); a note is refused only when all are empty. Kept; the stricter option is requiring every enabled layout's front.
- [x] **Add card on decks linked to a source (#229).** Shipped: decks linked to a Sheet, cloud file or package still show Add card, with a notice that a card typed only here may be archived at the next refresh. Kept, over hiding the button.
- [x] **Keys in the Add card form (#229).** Shipped: Enter = Save and close; "Save and add another" keeps the tags. Kept.
- [x] **Arrow keys and swipe actions (#230).** Shipped: arrow keys stay fixed; only swipes are remappable. Kept.
- [x] **A swipe mapped to a hidden button (#230).** Shipped: when Hard or Easy buttons are hidden, a swipe mapped to them falls back to Good. Kept.
- [x] **Flip style on answer-typing cards (#230, #233).** Shipped: cards whose front holds the learner's own answer (typed, choice, draw, and typed cloze since #233) ignore "Turn the card" and keep Add below, so the answer feedback stays visible. Kept.
- [x] **Deck-row layout toggles with the Advanced switch off (#231).** Shipped: the toggles (Draw, custom layouts) stay visible. Kept.
- [x] **What counts as "uses advanced features" for a linked deck (#231).** Shipped: a deck linked to a non-native source (package, local_file, Google Sheets) turns the switch on. Kept.
- [x] **Auto-on is never saved (#231).** Was: it is computed live and saved only when the user flips the switch. Linking a Sheet through "Bring my cards" turns all advanced sections on, and deleting the last course or lesson page (with no explicit choice) hides the Courses/Pages panels, including the place to create one. Decided: save the auto-on result once it is first detected (sticky on), so features never vanish on their own; built in `feat/advanced-sticky-auto-on`.
- [x] **"Other layouts only" direction (#232).** Shipped: a fourth study-direction option appears when another layout (Draw, Typed, custom) is on, so studying only those stays possible. Kept.
- [x] **A deck with no direction enabled (#232).** Shipped: it shows a disabled "Choose a direction" and writes nothing until the user picks. Kept.

### Decided 2026-12-04 (#227)

- [x] **Who gets the Study "Show Answer" button hidden by default?** Decided 4 Dec: any device whose primary pointer is coarse (phones and tablets, including the browser PWA); a fine-pointer device (a PC, a touchscreen laptop) shows it. Owner in chat, picking option 1 of "any touch phone or tablet" vs "only the installed mobile app": "1". Kept as shipped in #227; the per-device Settings toggle overrides it.

### Decisions needed (wave 1, #184)

- [x] **Token for `keep-prs-current.yml`.** Done 30 Nov, as recommended (see the end of the next item). The workflow only lists behind PRs until it has a token that can update their branches (the default `GITHUB_TOKEN` would not start CI on the update). Recommend a new GitHub App used only for this, installed on `flashcards` only, with Contents, Pull requests and Workflows read/write. Add a `branch-updater` environment limited to `main`, the variable `BRANCH_UPDATER_CLIENT_ID` and the secret `BRANCH_UPDATER_PRIVATE_KEY`. Alternatives: reuse `greenbean-agent` (its key then sits in this repo), or keep pressing Update branch by hand.
- [x] **Decided 2026-11-29** (owner in chat: "I approve all your recommendations"): `keep-prs-current.yml` gets a new dedicated GitHub App. The workflow already reads `BRANCH_UPDATER_CLIENT_ID` and `BRANCH_UPDATER_PRIVATE_KEY` in the `branch-updater` environment. Done 30 Nov: the App is `flashcards-branch-updater`, installed by the owner, and `branch-updater` is limited to `main`. Dispatched run 46465481012 got the App's token, which proves the variable, the secret and the installation.
- [x] **Decided 2026-11-29** (same words): port the `hookspath-ask` one-pass fix to the other repos now that #191 merged.
- [x] **Decided 2026-11-29** (same words): accepted, an older build can't restore a format 3 backup.

### Decisions needed (overnight 2026-11-28)

- [x] **Pages-viewer warnings (#147).** Decided 8 Dec: left as recommended. `speakText` warnings from the Pages viewer no longer reach the Study banner, and Pages has no warning display of its own. Recommend leaving it until Pages gets its own warning display.
- [x] **Tauri licence keys are off by default (#157).** Decided 8 Dec: kept as recommended. Desktop builds refuse licence keys unless built with `VITE_STORE_LICENSE_KEYS=true`, and the keys-off message says "unlock it through the store" though Tauri has no in-app purchase. No release workflow sets the flag today. Recommend keeping keys off by default and setting the flag in the direct-download release build when one exists (reword the message then).

### Decisions needed (section 4 follow-ups, #205)

- [x] **Should a starter seed ever beat your edit (W6)?** Owner, 30 Nov: "4. Yes" (a user edit always wins). Built in #208. Before #208, a starter deck's text and your edits to it are plain last-writer-wins by clock. So an edit not yet synced can lose to another device seeding the same starter deck at a later clock: that field then shows the starter text again (your edit stays in the history, it isn't deleted). Recommend: a user edit always wins over a starter seed, whatever the clock (seeds rank below every edit; upgrades keep their own order). The alternative is to leave it, since it needs two devices seeding the same deck while an edit is unsynced. `packages/core/src/events/starter-upgrades.ts` ("Known gap").

### Decisions needed (wave 6, #208, #209)

- [x] **Should the edit-beats-seed rule also cover tag changes and deck moves, not only field edits? (#208).** Decided 1 Dec: yes. Owner, 1 Dec: "I approve all the recommendations from the decisions for owner." Built in the next PR: tags and a note's deck get seed registers (`note:<id>:seedtags`, `note:<id>:seeddeck`) like fields, so a user's tag change or deck move beats any starter seed whatever the clocks; snapshot format 5, and a version 1–4 snapshot holding an off-epoch tags or deck register is replayed from the log once. Deck-level fields (a deck's own settings) are still plain last-writer-wins.
- [x] **Accept the gap where a legacy unflagged, off-epoch seed beats a newer flagged seed? (#208).** Decided 1 Dec: accepted, no code change. Owner, 1 Dec: "I approve all the recommendations from the decisions for owner." It affects only very old installs, and fixing it needs a migration.
- [x] **Should choice-mode options stay pinned after you answer, until the next card or an undo, even if the card's tags change meanwhile? (#209).** Decided 1 Dec: keep, no code change. Owner, 1 Dec: "I approve all the recommendations from the decisions for owner."
- [x] **Fix the `ws`/`tar` advisories first (wave 6, F1)?** Decided 1 Dec: yes, first. Owner, 1 Dec: "I approve all the recommendations from the decisions for owner." Done in #218.

### Open, batch 2026-11-27 (#137, #138, #144)

- [x] **Background refreshes hold an update that would archive notes (#137).** Shipped: the update waits until a manual refresh says Continue. Recommend keeping it. Decided 2026-11-28: kept as shipped. Owner in chat: "I approve all your recommendations".
- [x] **Cancel on the archive preview isn't remembered (#137).** Shipped: the next manual refresh asks again. Recommend keeping it. Decided 2026-11-28: kept as shipped. Owner in chat: "I approve all your recommendations".
- [x] **What the dictionary speaker says for Hanja and Japanese entries (#138).** Shipped: the headword. Recommend speaking the 음훈 (물 수) for Hanja and the kana reading for JMdict entries, after listening on a device. Decided 2026-11-28: keep the headword for now; switch to the 음훈 and the kana reading once a device listen confirms they sound right (see "Needs the owner (hands-on)"). Owner in chat: "I approve all your recommendations".
- [x] **Cloud TTS clips from lookups are saved in the collection and synced (#138), as on study cards.** Recommend keeping it. Decided 2026-11-28: kept as shipped. Owner in chat: "I approve all your recommendations".
- [x] **The language offer (#144).** Shipped: it shows only as a Library row, never on Study; "mostly another script" means CJK characters at least as many as Latin letters; it offers only ja, ko and zh; it asks once per deck, and Undo doesn't bring it back. Recommend keeping all four. Decided 2026-11-28: kept as shipped. Owner in chat: "I approve all your recommendations".

### Decided 2026-11-27

The decision queue was cleared on 2026-11-27 with the owner's go-ahead: every shipped default in the "Decisions needed" sections below was kept, and any of them can be reopened by asking. The owner then accepted every recommendation below the same day. Items marked **To build** are approved work; tick their source item once merged.

#### Study and editing

- [x] **New decks copy the Settings card order.** A deck created or imported after choosing "Random (all decks)" starts in source order. Recommend: copy the Settings default when a deck is created or imported. Decided 2026-11-27: **To build.**
- [x] **Set the language of older Sentence, Cloze and Grammar decks (C8).** A deck linked from a sheet before #93 still speaks English, and no screen changes a deck's language. Recommend: offer once, for each such deck whose text is in another script, to set its language. Decided 2026-11-27: **To build.**
- [x] **Preview before a re-import archives notes (C9).** Re-importing with archive-on-upgrade archives every note whose `id` changed, with its review progress. Recommend: show how many notes it would archive, with Cancel. Decided 2026-11-27: **To build.**
- [x] **Starter-upgrade race (#83).** An unsynced edit of a field that still holds the old starter text can lose to the upgrade. Recommend: build the new event that lets replay order the upgrade against local edits. Decided 2026-11-27: **To build.**
- [x] **Wording when the web token helper fails.** Web Google now shows "helper unavailable" with tap-to-renew, not "sign in again". Recommend keep. Decided 2026-11-27: Kept.

#### Content and licences

- [x] **Korean example sentences.** The only compatible source is Tatoeba (CC BY): per-sentence credits, no pinned release, uneven English, and matching inflected Korean to a headword needs morphology. Recommend: keep `example` empty for launch and revisit Tatoeba after. Decided 2026-11-27: Empty for launch; revisit Tatoeba after.
- [x] **KRDict audio.** Its licence excludes sounds; using them needs written confirmation from NIKL. Recommend: keep it out, and give the dictionary a speaker button that uses device TTS instead. Decided 2026-11-27: Audio stays out. **To build:** a dictionary speaker button that uses device TTS.

#### Money, accounts and remote data

- [x] **Apple Developer Program account.** Signing, notarizing, iCloud on the Mac, and every iOS or Mac store release wait for it. Recommend: get it when you are ready to start TestFlight; it is on the launch path. Decided 2026-11-27: The owner gets it when ready to start TestFlight (owner action, under "Needs the owner (hands-on)").
- [x] **Never rotate the licence key unless the private key leaks (#87).** Rotating locks out every key already issued. If it leaks, ship the old public key beside the new one for a transition. Recommend accept. Decided 2026-11-27: Accepted as policy.
- [x] **Old sync snapshots stay in the cloud (#120).** Big collections upload a ~5 MiB snapshot every 500 events and never delete old ones. Recommend: delete nothing remote until a real collection shows the space matters, as already decided for segment files. Scaling the upload interval with the snapshot size needs no owner call. Decided 2026-11-27: Nothing remote is deleted; the threshold scaling stays listed under "Sync engine (#120)".
- [x] **Dependabot alert 3 (`glib`, Linux desktop only).** No fix until Tauri moves to gtk-rs 0.20+, and app code never calls the unsound API. Recommend: dismiss it as tolerable risk with that note, and bump when Tauri does. Decided 2026-11-27: Dismissed as tolerable risk on GitHub, 2026-11-27.
- [x] **Security jobs as required checks.** Recommend yes, once `dependency-review` tolerates being skipped outside pull requests. Decided 2026-11-27: **To build:** make `dependency-review` tolerate a skip outside pull requests, then the owner-approved ruleset change makes the Security jobs required.

## Release week, 9 Dec 2026: what landed

- #287: release foundation (one version source, release env check, 1 free deck, starters free).
- #288: legal and store drafts, plus a store screenshot script.
- #289: core and sources fixes, plus the snapshot cadence scaling with collection size.
- #293: Android Back closes the Study Filter and Import/Export panels.
- #294: the tablet rail layout clears the bottom inset, and the document no longer scrolls.
- #290: the `tar@8.0.5` release-age exemption is dropped.
- #291: signed Android release bundle, the `release-android` workflow and the Play release guide.
- #292: the Windows release workflow, the in-app updater (inert until `TAURI_UPDATER_PUBKEY` is set) and the Microsoft Store build.
- #290, #291 and #292 touch rails; agy could not run, so the owner approved them by hand in chat (9 Dec 2026). agy read them on 13 Dec.
- #298 (10 Dec): iOS follows the root version, a half-filled `keystore.properties` fails the release build, no Facebook SDK; applied-event ids packed per device, the suspended-card cache sees deletes, a one-deck-queue property test; "Hidden from study" wording and its tests, a #277 test; Library polish and a starter-restore test; banners clear the bottom inset.
- #299 (10 Dec, from the 9 Dec security and optimization reviews): `.xlsx` files checked under zip caps (and a hang on sheets of 512 KB or more fixed: fflate's blob Worker was blocked by the CSP); synced media MIME from the checked extension; desktop SQLite refuses ATTACH; small sync pulls apply on the main thread, the pull snapshot scales with the collection, Library counts notes in one pass, the cloud snapshot serializes once.
- #300 and #301 (13 Dec, after agy's rail audit): #300, the test-only search override only in e2e builds, plus a verify check that release bundles drop it, and deploy-web's release env check; #301, tests for the release workflows.

## Release week, 9 Dec 2026: backlog

- [x] `LibraryScreen` `handleRestoreDeck`: the starter-restore branch is untested (#287). Done in #298.
- [x] iOS version drift: Android and Tauri read the root `package.json` version, iOS doesn't yet (#287). Done in #298 (generated `apps/mobile/ios/version.xcconfig`).
- [x] A partly filled `keystore.properties` quietly gives an unsigned release build; warn or fail (#291). Done in #298 (fails `preReleaseBuild`).
- [x] The `release-android` and `release-desktop` workflows have no tests (#291, #292). Done in #301.
- [x] `appliedEventIds` allocates a Map per replay (#289). Done in #298.
- [x] Sync-pull snapshots at 20k cards (perf follow-up to item 5) (#289). Done in #299.
- [x] Two fixed banners (`BackgroundRuntime.tsx` `bottom-0`, `AutoBackupRuntime.tsx` `md:bottom-4`) ignore the bottom safe-area inset; short-landscape phones' main padding ignores it too (#294). Done in #298.
- [ ] Cold boot on a 50k-card collection keeps the in-page splash up 4-8 s on a Galaxy Tab S10 Lite (see `docs/perf-boot-50k.md`; item 1b, the packed snapshot, is built since: measure it again on the tablet).
- [x] The social-login plugin brings a Facebook SDK receiver into the merged Android manifest; check whether it can be removed. Done in #298 (`providers.facebook: false`).
- [x] Library: the search box is indented ~60 px against its row; "SRS · Random" truncates at 320 px; Library details shows the word "Image" instead of a thumbnail. Done in #298, except the truncation: the Study header's first row never wraps, so at 320 px the chip still truncates (its title holds the full text) rather than push ⋯ off screen.
- From the 8 Dec run (#272-#278), agy's and the reviewer's notes:
  - [x] Writes wait for the boot reader (`packages/platform-web/src/storage/lazy-storage.ts`, the write path chained behind boot reads), and `openExisting` in `boot-reader.ts` has no timeout: on a WebView where `indexedDB.databases()` or `open()` never settles, writes hang with the reads. Add a timeout on the reader's open that falls back to Dexie (agy, #272). Done in the 17 Dec follow-ups batch. The reader's open now gives up after 4 s and hands reads and writes to Dexie.
  - [x] The suspended-card cache in `packages/core/src/events/suspension.ts` refreshes only when the `fieldHlcs` map changes size, so it assumes registers are never deleted. Assert that, or key the cache on a version counter (agy, #272). Done in #298 (`RegisterMap` counts deletes).
  - [x] One-deck queues walk `state.cardIdsByDeck` (`packages/core/src/study/queue.ts`); a state built without that index drops cards. Add an equivalence test over the Worker patch path (agy, #272). Done in #298.
  - [x] `planBackupReview` (`packages/core/src/backup/restore.ts`) resolves a review's deck only through `backupDeckOf`, so a review of a cloze variant removed before the backup (deck not deleted) resolves to `''`; and `CLOZE_VARIANTS_PROBED = 20` (`active-reviews.ts`) misses variants above 20. Test both edges (agy, #272). Done in the 17 Dec follow-ups batch. A real bug: restore now also checks this device's deck deletes; the 20-variant limit is kept and pinned by a test.
  - [x] Hide-from-study wording (#274), done in #298: one state reads "Hidden", "Hidden from study" and "Returned N notes to study"; use "Hidden from study" everywhere except the "N hidden" badge. "Mature remembered" as a Stats tile reads awkwardly ("Remembered (mature cards)"). The `suspended` → "Hidden" branch of `StudyFilterPanel.stateName`, the Auto-hide leeches copy and the Anki preview line have no test.
  - [x] #277: no test pins the `firstSession || !syncAskPending` override in `StudyScreen.tsx` (keep the deferred sync module pending to cover it). Done in #298.
  - [ ] #277: `isFirstStudySession` writes a module-level WeakMap during render (StrictMode-safe today).
  - [x] #278: Excel has no sheet id, so a renamed sheet other than the first becomes a new deck and the old one goes through the archive preview; test a rename made in the same refresh as a new sheet. Real Dropbox and Google Drive workbooks are untested (OneDrive only against the fake server). Done in the 17 Dec follow-ups batch. (test only; real Dropbox and Drive workbooks still untested).
  - [x] #276: with the Import panel's fixed height gone, its lazy tab's Suspense placeholder makes the panel jump as it loads; give the placeholder the panel's minimum height. Already fixed in 319d53b4 (12 Dec): both lazy tab fallbacks have `min-h-[24rem]`.
- From the 9 Dec release run (#298-#302), reviewer notes and the optimization review:
  - [x] Since #299, the e2e sync test of 500 pulled events runs on the main thread, so the replay worker lost its e2e coverage. Done in #302 (a 2,000-event pull checks the worker hydrates and applies).
  - [x] `packages/core/src/events/tag-adds.ts` keeps an index that assumes registers are only added, the same assumption #298 fixed for the suspended-card cache; key it on deletes too or assert it. Done in the 17 Dec follow-ups batch. The index now rebuilds after a delete, a clear or a replaced map.
  - [ ] Perf: sort only the new cards a queue needs (`packages/core/src/study/queue.ts`) instead of all of them (optimization review P5).
  - [ ] Perf: snapshot serialization sorts and copies every review (core, high-risk; optimization review P6).
  - [ ] Perf: `appliedEventIds` is kept after a boot without a snapshot (`packages/core/src/events/replay.ts`); drop it once the log is replayed (optimization review P7).
  - [ ] A workbook whose zip entry names start with "/" is refused by the zip safety check as unsafe (#299). Right under §13; revisit if a real exporter writes names that way.
- [ ] Device QA owed: the typed-answer keyboard check (needs a typed layout without touching shared note types); starter photo cards in Study (the starter deck is archived on the test tablet); real-device checks of #293 (Back on Filter and Import/Export panels) and #294 (tablet bottom inset, no document scroll).

## Left over from the 12–15 Dec improvement push

- [x] Local snapshots: when the newest one is unreadable and the app falls back to one in an older format, it skips the check of the sync cursor against the log. It can't happen until a snapshot format 7 exists, so fix it with that change: throw `LocalSnapshotUnreadableError` once a newer key was unreadable, or have `planColdStart` check the cursor. Done with 1b: SQLite storage marks the older record `newerUnreadable`, and `planColdStart` then checks it and the log against the cursor.
- [x] The 320 px overflow e2e checks (`layout-phone-misc.spec.ts` and others) do not open every dialog or sync panel; add the missing ones. Done in the 17 Dec follow-ups batch. (`layout-phone-panels.spec.ts`). Still not checked at 320 px, as they need linked files, an archive or a cloud sign-in: the unlink-decks dialog, the archive preview, the Drive/Dropbox/OneDrive pickers and Drive file-link panel, the Anki import panel, and the post-session "Sync my devices" prompt.
- [ ] `release-desktop.yml`: a signing `.pfx` that also holds its issuer's certificates gives several thumbprints, which `scripts/desktop-release-config.mjs` refuses. Pick the certificate with a private key, and delete the file even when the import fails (agy, batch of 13 Dec).
- [x] Settings licence card: a build that refuses licence keys can show the key field for a moment, until `getPurchase()` answers (agy, batch of 13 Dec). Done in the 17 Dec follow-ups batch.
- [x] Study: a cloze card whose whole speakable text is inside the deletion shows the speaker button on the front, but tapping it does nothing. `showSpeaker` in `StudyScreen.tsx` checks the back's audio before the reveal (agy on #316). Done in the 17 Dec follow-ups batch.
- [x] The wrong-clock notice (`ShellNotices.tsx`) rescans reviews only at launch and after a sync, so restoring a backup or resetting the collection leaves it out of date until then (agy on #316). Done in the 17 Dec follow-ups batch. It also rescans when the state is replaced or the undo stack is emptied (a restore clears it).
- **Decided, not built: an ESLint cache in CI (W28b, 15 Dec).** Our rules use types, and ESLint's cache re-checks a file only when that file or the config changes. A type changed in one file would leave a stale pass in the files that use it.

## 6 Dec test-notes batch: what landed (#255)

- Settings: the sunset promise, licences and attributions, and device ID moved into a collapsed "About & legal" section at the bottom; the licence card, Load Sample Decks and Reset stay visible.
- Themes: System (default), Light, Dark, Paper and Midnight, plus custom themes per device (background, surface, text, accent; live preview; contrast warning; JSON export/import). `apps/web/public/theme-boot.js` applies the theme before first paint; `data-scheme` is always set, and System follows the OS.
- Study: the deck button always reads "Study deck ▾" with the active deck as muted text; the Filter panel shows tags at once, adds New / Learning / Due / Leech chips, offers one study action only after a choice, and keeps presets, sets and custom study under "More ways to study"; "Needs review" became "Check AI card" ("AI cards to check (N)" in the Library).
- Boot: a splash (icon and "Flashcards") paints from `index.html` before any JS; the Android launch splash uses the same colours; boot reads go out together. First paint went from none to about 0.1 s; time to the app is unchanged within noise.
- Starter decks: release 1.3.0 adds three photo cards to the Korean Starter deck; a user's own image edit wins.
- Bundle: initial study-screen JS 159.56 KB before, 159.71 KB after (about 0.29 KB left).

## Backlog from the 6 Dec test-notes batch

- [x] **Labels on the Study count chips (deferred by the owner, 6 Dec).** The blue/orange/green numbers are new, learning and due-review cards; only a hover tooltip explains them, so touch users can't tell. Proposed: words on the chips ("3 new · 5 learning · 12 due"). Owner, 6 Dec: "let's defer any changes to the colored numbers to a later date". Owner, 8 Dec: approved for touch devices (see "Decided 2026-12-08"). Done in #275 (9 Dec).
- [ ] **Image import gaps (deferred by the owner, 6 Dec).** (a) Report images an import drops or can't find in its summary (Anki missing media is dropped silently today). (b) Save Sheets `=IMAGE("https://…")` / https image links into the collection at import, so they work offline (native through CapacitorHttp for any host; web only where the host allows CORS). (c) Flashcards Deluxe media folder / zip import. Images embedded in a Sheets cell stay unsupported. Owner, 6 Dec: "Also defer E (image import) for a later date".
- [x] **Shrink or restructure the local snapshot to cut boot time (#255).** On a 5,000-card collection the stored snapshot is 10.5 MB; reading it from IndexedDB (~240 ms at 4x CPU) and hydrating it (~160 ms) is most of boot, so overlapping the other reads saved nothing measurable. Researched 8 Dec 2026: built as perf plan items 1a and 1b under "Performance plan (8 Dec 2026)" in "Still open"; tick this when 1b lands.
- [x] **Core sample card text still says "verify nuance and mark reviewed" (#255).** Reword to "mark checked" in the core sample data. Done (9 Dec): no "mark reviewed" is left in `packages/core/src`.
- [x] **Core-level tests for the 1.3.0 starter upgrade (#255, agy batch note).** `packages/ui/tests/starter-upgrade.test.ts` covers 1.2.0 → 1.3.0, a cleared image surviving and `MediaAdded` after the bytes are stored; `packages/core/tests/starter-upgrade.test.ts` has no direct test of `addNewStarterFields` / the `MediaAdded` ordering. The `MediaAdded` ordering half is done (9 Dec): `packages/core/tests/starter-upgrade.test.ts:1197`. The `addNewStarterFields` test is done too (#289, 9 Dec 2026).
- [ ] **Check on the Pixel and Galaxy Tab (#255):** the "Study deck" picker over its invisible select and how TalkBack reads it; the splash hand-off in dark mode; theme export/import pickers and the status-bar colour; how the starter photos look; at 320 px the Study header's Edit button wraps to a second row.

## UX batch: what landed (2026-12-04)

- #229: onboarding adds a language's only starter deck on the first tap; an Add card button on deck rows and in Words.
- #230: Settings lets you choose what each swipe does (default unchanged) and how a card flips (Add below or Turn the card).
- #231: an Advanced features switch, off for new users and auto-on for collections already using courses, pages, linked sources, fitted FSRS weights or custom layouts.
- #232: a per-deck study direction replaces the deck-row Recognition/Production buttons.
- #233: typed cloze keeps Add below in Turn mode; tests for the new-card queue position and for Turn mode on cloze and listen.
- Bundle: initial study-screen JS is about 159.3 KB of 160 KB after this batch (about 0.7 KB left). The next branches must aim for zero initial-bundle growth.

## Phase 14 batch: what landed (2026-11-22)

- [x] **Secure-store bridge for phone tokens (release blocker): code complete, not yet built natively.** `@flash/capacitor-secure-storage` (`packages/capacitor-secure-storage`): iOS Keychain (after first unlock, this device only, no iCloud sync) and an Android Keystore AES-GCM key over app-private SharedPreferences. The Microsoft refresh token, the Google and OneDrive session access tokens and the BYO TTS config live only there. Older copies are migrated at launch. Phone OneDrive refreshes go through CapacitorHttp, because the capgo plugin writes refreshed tokens back to plaintext storage. Google on Android had the same problem: the plugin writes the ID and access token, but no refresh token, to plaintext SharedPreferences, and the app now deletes that copy. Google on iOS uses the SDK's Keychain. Evidence with file and line: `docs/native-shells.md` "Phone secure storage".
- [x] **Android Microsoft redirect:** Custom Tabs (`androidUseCustomTabs`) plus a `flashcards://oauth` intent filter. The plugin checks state and PKCE natively. Android Auto Backup now excludes the token SharedPreferences files.
- [x] **"Sync my devices":** one button in Settings, on the empty screen and in the one-time prompt. iCloud is the default where an iCloud transport exists (iOS only today); Google Drive is the default elsewhere. The other providers are listed below it.
- [x] **Add-device QR code and link (web build):** they carry the provider code and the manifest `collection_id` only. The receiving device parses them against an allow-list, strips them from the URL, and never shows onboarding while it joins a collection. Native shells first showed text instructions only; they now show a QR code and a `flashcards://add-device` link too (PR #20, see below).
- [x] **Guided "Bring my cards" import** in the Library. Detection reads the content, not the extension: Flashcards Deluxe/plain CSV and TSV, Anki `.apkg` (anki2/anki21/anki21b), `.flashpkg`, and Google Sheets links. It routes to the existing importers. Non-UTF-8 CSV and `.xls` files get a "Save as CSV UTF-8" hint.
- [x] **Curated starter decks (partial):** "Korean Starter: Beginner Words" (145 notes: the NIKL 2003 level-A list under KOGL Type 1, with English meanings from Wikidata lexemes under CC0) and "Mandarin Basics: Common Characters" (150 characters from Unihan 17.0.0 under the Unicode License v3). Both are built by `scripts/build-starter-decks.mjs`, load lazily, and are attributed at deck level (deck description, Settings > About & Open Data Licenses, `THIRD-PARTY-NOTICES.txt`); since 1.2.0 no card carries a credit in its Notes field. Japanese and English keep their sample decks (see the decisions below).
- [x] **Cloudflare Pages `_headers`** is committed in `apps/web/public`. `apps/web/tests/headers.test.ts` keeps it in sync with `PRODUCTION_CSP` and with §6 of the setup guide.
- [x] **Anki `kana:` / `kanji:` fields** first stored readings only or bases only, like Anki. PR #17 (2026-11-23) replaced that: import keeps the full ruby, and a per-layout `ruby_display` flag decides what shows (see "Import" below).
- [x] **Anki field languages:** the detected language of each field is shown in the import summary, where it can be changed.
- [x] **Anki suspended state** (`queue = -1`) imports as `CardSuspended` (reason `manual`), unless the card already has suspend history in the app. Buried cards import as normal.
- [x] **Anki media:** every image and sound reference in a field is kept, up to 20 of each, with a warning when more are dropped.
- [x] **Onboarding:** Korean is listed first (English first on a Korean-locale device), with nothing preselected. Onboarding appears only on empty collections; existing users with no sync get the one-time "Sync my devices" prompt. Empty screen: "I already use this app: sync my devices" and "Bring my cards"; "Load Sample Decks" is removed. Reset Local Device Data clears `onboarding_v1`.
- [ ] `docs/onboarding-review.md`: it now holds a **developer-measured baseline** (Chromium Playwright on Windows: 2 taps; about 0.3 s on desktop and 1.1 s on a phone viewport) and templates for the real audit. The **tester audit on real devices** with non-technical testers is still to do, and it is the store-launch gate.

## Owner decisions from the Phase 14 batch (decided 2026-11-22)

The owner answered every open decision on 2026-11-22. **To build** marks work that is now approved. **Kept** marks a shipped default that stays. Tick a To build item once it is merged.

### Starter decks

- [x] **Japanese starter deck: kept.** It keeps the sample decks. JMdict/EDICT and KANJIDIC2 (CC BY-SA 4.0) and the Unihan-only kanji deck were both turned down for now.
- [x] **Mandarin: kept.** Common characters from Unihan (Unicode License v3), not HSK words under CC BY-SA.
- [x] **Korean is NIKL level A (beginner), not TOPIK I: kept.**
- [x] **Deck size of about 150 notes (`STARTER_DECK_SIZE`): kept.**
- [x] **Gloss spot-check report (PR #16, 2026-11-23):** written as `docs/starter-gloss-review.md`. Still open: the owner reviews it and decides which fixes to take. No generated deck was edited, and accepted fixes have to go through `scripts/build-starter-decks.mjs`. Original brief: List the vague, encyclopedic or wrong Wikidata glosses (개 "domestic animal") and terse Unihan `kDefinition` glosses in both starter decks, each with a suggested fix and the licence of the fix's source. Nothing is hand-edited: the owner reviews the report first, and fixes have to go through `scripts/build-starter-decks.mjs`.
- [x] **Korean homographs** (그, 이, 일, 팔): kept as they are. The `vocab-ko` template doesn't change.
- [x] **Attribution placement: kept.** The per-card credit in Notes stays. Nothing is added to Settings > About or to onboarding.
- [x] **English starter deck: kept.** It keeps the sample deck, and no source research is planned.

### Sync and add-device

- [x] **Native add-device QR code and link with a `flashcards://add-device` deep link (PR #20, 2026-11-23).** Not yet tried on a real phone or desktop (see "Not verified"). Original brief: It needs no domain. It uses the same payload (the provider code and the manifest `collection_id`) and the same allow-list parsing and URL stripping as the web build. Register the scheme for Android (intent filter), iOS (`CFBundleURLTypes`) and Tauri (deep-link plugin). Show the QR code in native shells. App Links and universal links wait for the §16 domain decision.
- [ ] **macOS iCloud transport (PR #22, 2026-11-23): built, but unsigned and untested on a Mac.** The Tauri iCloud Drive transport and the new `.github/workflows/desktop.yml` unsigned macOS CI build are merged. Remaining: wire the entitlements into `tauri.conf.json` (needs a signing identity and provisioning profile), sign and notarize, and test real iCloud sync on a Mac (see "Owner decisions (2026-11-23)"; the owner has no Apple Developer account yet). Original brief: **macOS iCloud transport** for the Tauri desktop app, matching the iOS iCloud Drive transport (the ubiquity container and the same file layout, so iOS and macOS share one collection). Once it exists, iCloud becomes the "Sync my devices" default on macOS. It can't be built or signed on the Windows machine: compile it in macOS CI, and list the entitlements and Apple-side setup the owner has to do.
- [x] **Merged the duplicate Google Drive entry (PR #20, 2026-11-23).** Original brief: Keep "Sync my devices" at the top, and hide a provider's own Connect button while that provider is the active sync choice.
- [x] **Ask before adopting a different collection (PR #20, 2026-11-23).** Original brief: On a collection mismatch, offer "Use the synced collection" or "Keep this device's cards" before the engine switches. Both choices keep every event, so either can be undone.
- [x] **A device with cards opened from an add-device link** goes to Settings once per page load: kept.

### Import

- [x] **Anki pre-import summary (2026-11-22).** A picked or detected `.apkg` is read once (with its review history) and converted as a dry run. The summary lists notes, decks (new or existing), note types, media, suspended cards and how many reviews could come along. Nothing is imported until Import is pressed, and "Include review history" stays off unless ticked. Import converts again against the current collection. The Library's "Import Anki (.apkg)" panel works the same way.
- [x] **Keep ruby for `kana:` / `kanji:` and add a render flag (PR #17, 2026-11-23):** readings, bases or both, per layout (`ruby_display`). Original brief: Import stores the full ruby. A per-layout flag (readings only, bases only or both) decides what's shown, so no text is lost. Cards imported before the change keep their reduced text.
- [x] **Column-mapping step (2026-11-22)** for CSV/TSV, Flashcards Deluxe, Excel `.xlsx` (first sheet), rows pasted into the Bring my cards text box, and Google Sheets.
  - **The guess** (`@flash/core/import-mapping`): header names first (field keys and labels, then English and Korean synonyms, so `word / definition / example / category1-3` maps with no changes). Then the first 20 rows (script, length, repeated values, media URLs). Then column order.
  - **The note type and language** of a new deck are guessed from the script of the rows. Whether row 1 holds column names is guessed too, and can be switched.
  - **On screen:** every column can be changed, and a preview shows the first notes as stored.
  - **Unmapped columns and categories:** columns nobody could place go to Notes as `Header: value` lines; empty ones are skipped. Category columns become flat tags, one per value.
  - **Saved mapping:** a Sheet's mapping is saved on its deck as `SourceRef.column_map` (through `DeckCreated` / `SourceLinked`), so it syncs and applies on every refresh. A column added later falls back to matching by name.
  - **Removed from the Library:** the Paste CSV / TSV form, the "Import CSV/TSV" button and its "Anki furigana" toggle. The toggle is now on the mapping screen.
  - Builds from before this change ignore `column_map`. When one of them refreshes a Sheet, its `SourceLinked` drops the saved mapping, which then needs linking again from Bring my cards.
- [x] **Imported suspensions use reason `manual`: kept.**
- [x] **A pasted Google Sheets link that returns 404** under `drive.file`, followed by the Picker hint: kept.

### Phone secure storage

- [x] **Say why after a lost Keystore key: Android (PR #20) and iOS (PR #27), 2026-11-23.** iOS keeps a key-name-only marker per stored secret in the app database and shows the notice when a marker outlives its Keychain item; the fresh-install wipe, sign-out and Reset stay silent. Not run on a device. Original brief: When stored secrets are dropped because the Keystore or Keychain key is gone, tell the user once why they have to sign in again, instead of signing them out silently. Moving the BYO TTS key and wiping leftover Keychain items on a fresh install stay as they are.
- [x] The plugin's WebView fallback, used only when no browser at all can open the sign-in page: kept.
- [x] The SQLite database stays in Android backups; only the token files are excluded: kept.

### UX feedback (owner, 2026-11-22)

- [x] **#1 Remove "Paste CSV / TSV":** done in the column-mapping change (PR #14).
- [x] **#2 language-aware menus and settings (PR #23, finished in PR #29, 2026-11-23).** `deriveActiveLanguages` in core drives the menus and settings; PR #29 added Settings > Languages, pack filtering and the archived-deck rule. Original brief: Options that apply only to one language (furigana and `kana:`/`kanji:` import options, Hanja, pinyin, stroke order, per-language TTS voices and so on) appear only when that language is in the collection or was chosen at onboarding. Adding a language later brings its options back. Nothing is deleted, and an imported deck in a new language counts as adding that language.
- [x] **#3 explain tags (PR #21, 2026-11-23):** a "How tags work" panel and an import hint. Original brief: Add a short "How tags work" panel in the tag manager and Browse. It covers tags as categories, the `::` hierarchy, and filtering Browse and Study sets. Add a hint on the import mapping step where category columns become tags.
- [x] **#4 Linked sources on PC:** this was never a PC limit. Linked OneDrive sources hadn't been built yet. They're now To build (see "OneDrive" below).
- [x] **#5 Dictionary browsing without typing, in both directions:** done in PR #13.
- [x] **#6 Differently structured files:** done in the column-mapping step (PR #14).

## Not verified on real devices or services

Only Chromium Playwright with faked endpoints has covered these.

- [x] Tauri attaching its CSP to Worker script responses, so the FSRS optimizer and the Anki SQLite WASM run under `'wasm-unsafe-eval'`. **Verified on Windows Tauri release (`flashcards-desktop.exe`, 2026-11-24):** both `apkg-writer.worker` (`sql-wasm-browser.wasm`, wrote valid `SQLite format 3` DB) and `fsrs-optimizer.worker` (`fsrs_browser_bg.wasm`, trained 660 items → 21 FSRS-6 weights) executed under live Tauri CSP with 0 CSP/console errors; also fixed `fsrs.free()` in `finally` not to mask WASM panic errors.
- Moved to "Needs the owner (hands-on)", under "Real devices and services".

## Decided, no change needed (2026-11-22)

- **OneDrive accounts:** personal only (tenant `consumers`).
- **Leech tag lost to a concurrent edit from another device:** accepted. It is rare, state converges, and the leech filter still finds those cards by lapse count.
- **Leech backfill timing:** once per launch, after that launch's first sync. An offline launch waits for the next one.
- **Anki deck mapping:** one deck per (Anki deck, model) pair, because a deck has a single note type here.

## Still open

### A phone restored from a backup (W04, 15 Dec 2026)

Built: a restored phone gets its own device ID (`docs/native-shells.md`, "A phone restored from a backup"). Left:

- [ ] Not verified on a device: restore a backup on a second phone (the device session), and check that both phones keep studying and syncing. The backup must come from a build that has this check.
- [ ] Page `CapacitorSqliteStorage.getDeviceEventsAfterSeq` (500 rows, as `getAllEvents` does). A first sync, a provider switch or a restore reads the phone's whole own log in one bridge call.
- [ ] After a restore, every launch replays the copied log until an edit or a sync that pulls events saves a local snapshot. Time it on a 20k-event log, then decide on saving one right after the move.

### Store permissions and iOS privacy manifests (W22, 15 Dec 2026)

Built: the Android release drops `USE_BIOMETRIC`, `USE_FINGERPRINT` and `USE_CREDENTIALS`; the rest are listed in `docs/store/play-data-safety.md`. The iOS app and the secure-storage plugin carry a `PrivacyInfo.xcprivacy`, and `native.yml` checks both are in the built app. Left:

- [ ] Not verified on a device: Google sign-in and the cloud sign-ins on an Android build without those permissions (the device session).
- [ ] App Store Connect's own privacy check runs only on an upload, which waits on the Apple developer account.

### Performance plan (8 Dec 2026)

A research pass measured snapshot size, boot, bundle and the study hot paths on generated 5k and 20k card collections. Evidence, designs and risks per item are in `docs/perf-plan-2026-12.md`, and the scripts that rerun the baseline are in `docs/perf-plan-2026-12-scripts.md`; read the item there before building it. None needs an owner decision. Order: 8 first (so later PRs show their gain), then 3 and 4 (independent, can run in parallel with 8), then 2, 1a, 1b, then 5's interim fix only if 1b slips, then 7 and 6. Items 1 and 7 both touch `snapshot.ts`; item 2 and 1b both touch `apps/web/src/main.tsx`, so land 2 first. Baseline on 4884000: initial JS 159.83 / 160 KB gz; a 5k-card snapshot with 10 reviews per card is 17.6 MB, 69% of it reviews.

- [x] **8. Real-browser boot bench.** `packages/platform-web/bench/boot.perf.ts` runs on fake-indexeddb, whose costs don't match Chrome's, so no PR can show a real boot gain today. Build a Playwright bench outside `verify` and `test:e2e` (its own config or project, own `E2E_PORT`, a `pnpm bench:browser` script): seed 5k cards / 50k reviews into a `?device=perf` database by writing events into IndexedDB from `page.evaluate`, as `tests/e2e/auto-backups-large.spec.ts` does; let the app write its snapshot, then reload with CDP `Emulation.setCPUThrottlingRate` 4 and report the median of N reloads, plus the long task when the snapshot is saved after 200 ratings. Catch: the `boot:*` marks in `main.tsx` exist only in dev builds, and the e2e server previews the production build; run against dev, time from outside (navigation start → first card visible, plus a main-thread CPU profile), or keep the marks behind a check that costs almost nothing (the budget has ~0.2 KB left). ~150 lines, no product risk. Done in e809824 (9 Dec): `pnpm bench:browser`.
- [x] **3. Library rebuilds every deck's study queue on every render.** `packages/ui/src/screens/LibraryScreen.tsx:945` calls `buildStudyQueue(state, { deckId })` per deck in the render body with no `useMemo`, and each call walks every card and regex-scans every `fieldHlcs` key: 297 ms per render at 50 decks / 20k cards, 53 ms at 20 decks / 5k (~1 s on a phone). Fix: `useMemo` on `[state, stateVersion, nowMs, tzOffsetMinutes, decks]`, plus a core `buildStudyQueuesByDeck(state, deckIds, opts)` that computes the suspended set and today's activity once and walks `state.cardIdsByDeck` per deck; test equality with the per-deck results on random collections. Turn `rate-path.mts` (scripts doc) into `packages/core/bench/study-queue.perf.ts` in the same PR. Expected ~300 → 30–40 ms. ~80 + 80 lines, low risk. Done in ad97671 (9 Dec).
- [x] **4. The per-rating queue rebuild misses the 16 ms budget on big collections.** StudyScreen's `useMemo` (`buildScreenQueue`) rebuilds the whole queue on every rate, undo and redo: 35–42 ms at 20k cards (all decks), 8–12 ms with one deck, 3.5 ms at 5k. Profile: `compareSourceOrder` (`packages/core/src/study/card-order.ts:42`, two `notes.get` per compare) plus `selectNewCards` 33%, sorting all ~8k new candidates to take 20 per deck; `listSuspendedCardIds` (`events/suspension.ts`) 10%, a regex over 120k keys. Fix: (a) decorate-sort with precomputed keys (same order); (b) a derived `suspendedCardIds` set kept in step in `applySuspensionRegister`, at hydration and in `patch.ts`, and compared by `check/database.ts`; (c) walk `cardIdsByDeck` when `deckId` is set. fast-check: identical queues to today's. Expected 40 → ~20 ms, one deck ~3 ms. ~100 + 100 lines. An incremental queue update is the bigger next step, only if a phone still misses 16 ms. Done in ad97671 (9 Dec).
- [x] **2. Boot reads without Dexie, Dexie loaded lazily (−27 KB gz initial JS).** Dexie is 26.9 KB gz of the initial chunk only because `DexieStorage` is imported eagerly; boot needs six reads (`kv`/`meta`/`snapshots` gets, `events` ranges on `local_seq` and `[device+seq]`). Add a ~120-line native IndexedDB boot reader in `platform-web` that opens without a version (aborts `onupgradeneeded`, so a fresh install gets empty results) and defers to Dexie when the db version is below Dexie's (declared × 10 = 40); start the Dexie import at once and send every write through it. Run the existing `DexieStorage` read tests against both; close the reader on `versionchange`. Initial JS 159.8 → ~133 KB. ~200 + 150 lines. Done in 1874949 (#271, 9 Dec): initial JS −28 KB gz.
- [x] **1a. `ReviewLog` class in place of the `reviewsByCard` Map (refactor, no format change).** Prepares item 1b: a class with the Map surface the ~34 uses rely on (`get`, `set`, `has`, `keys`, `values`, `entries`, `size`), in-memory backing only, kept lean because `replay.ts` is in the initial chunk (~1 KB gz, or land item 2 first). Route `patch.ts` and the replay worker's per-card review copies through it. Add the fast-check property serialize → deserialize equals direct replay for random logs with undo, deleted decks and typed answers, delivered through a snapshot mid-stream (covers the open convergence-test follow-up). ~250 + 150 lines; agy's high-risk audit applies. Done in #280 (9 Dec): `ReviewLog` plus the serialize → deserialize round-trip property test (it also covers the "convergence via snapshot" follow-up under "Deleting an archived deck").
- [x] **1b. Packed local snapshot (format 7) with per-card lazy review decode.** Reviews are 69% of the snapshot (~260 bytes of JSON per ~40 bytes of data), and boot builds 50k review objects it doesn't need (schedules are already in `cards`). Back `ReviewLog` with typed-array columns (16-byte uuids, HLC wall/counter/device index, no `card_id`) plus an overlay of decoded lists; find `reviewIdToCardId` misses in the packed id column instead of building that map at hydration; serialize copies untouched packed rows. The prototype (`pack-proto.mts`) round-trips losslessly: 17.6 → 5.6 MB, boot read + hydrate at 5k ~230 → ~105 ms (about −200–250 ms on a phone), and the 200-event snapshot becomes O(changed cards). Migration: a new `snapshots` key (e.g. `latest-v7`), the v6 `latest` record left frozen so a rolled-back build still boots (`planColdStart` would crash on a v7 record); cloud snapshots stay v6 JSON (expand on upload); Capacitor sends the arrays as base64 in its JSON chunks; decide whether a v7-bootstrapped device also writes one v6 record. ~450 + 350 lines; high-risk audit and a `/boost`-level review. Built 24 Dec 2026: 5k cards at 4x CPU, snapshot boot `ready` 1,305 → 932 ms (`docs/perf-boot-50k.md`). A device that bootstraps from the cloud writes one plain record too, so a rolled-back build still opens.
- [ ] **Drop the frozen plain snapshot after 1b.** The `latest` record stays beside `latest-v7` so a rolled-back build can boot, and costs its old size in storage (~10 MB at 5k cards). Once no build without 1b is worth rolling back to, delete it at boot and stop writing it at bootstrap. That also ends the extra memory a cloud bootstrap takes today: `runSyncCycle` (`packages/ui/src/state/syncRunner.ts`) holds the plain copy and the packed one together until both are saved, which on a phone with 20k+ cards raises the peak (audit note on #357).
- [x] **5. The snapshot every 200 events stalls a rating.** Interim fix done in #289 (9 Dec 2026): the cadence scales with collection size, `ceil(cards/10)` clamped to 200..2000; the packed snapshot (1b, 24 Dec 2026) took the save at 5k cards from 1,605 to 993 ms at 4x CPU; what is left is mostly cards and `fieldHlcs` (item 6). `packages/ui/src/state/AppContext.tsx:465-473` serializes synchronously inside `emitEvents`, then Dexie `put` structured-clones it on the main thread: ~150–290 ms at 5k cards, over 1 s at 20k. Item 1b removes most of it. If 1b slips, the ~10-line stopgap is to scale `LOCAL_SNAPSHOT_EVERY_EVENTS` (`localSnapshotCounter.ts`) with collection size, e.g. `max(200, cards / 10)` capped near 2,000 events (~60 ms of boot delta replay). Keep the D18 rule (serialize when the write is queued).
- [x] **7. Skip hydration's defensive clones when storage owns the snapshot.** `deserializeCollectionState` re-clones every note, card schedule and review because a serialized snapshot can hydrate twice; at boot and in the replay worker the object is a fresh structured clone nothing else holds. Add `{ owned: true }` for those two callers, and a test that a non-owned hydrate still doesn't alias. Est. −15–30% of hydration (−10–30 ms on a phone). ~30 lines. After 1b (both touch `snapshot.ts`). Done in #282 (9 Dec).
- [ ] **6. Pack cards and `fieldHlcs` in the local snapshot too.** Follow-on to 1b: the prototype shrinks cards 1.85 → 0.61 MB and `fieldHlcs` 2.36 → 0.54 MB (snapshot 5.6 → ~3.5 MB). Mostly a size win (fewer Capacitor bridge chunks); the web boot gain is small because the objects and the Map must still be built. ~200 lines.
- [ ] **9. Lazy audio stack (−4–6 KB gz initial), only if item 2 is not built.** ~6.7 KB gz of audio code (`useAudioController`, `device-speech`, `web-audio-player`, core `audio/tts`, `SpeakerButton`, `sources/hash`) is in the initial chunk. Loading it at idle risks iOS Safari's user-gesture rule (a tap that awaits an import loses the gesture), so it needs preload-at-idle plus a "tap again" fallback.
- [ ] **Small: drop the unused `type` and `card_id` indexes on `events`.** No product query uses them (only `hlc`, `local_seq`, `[device+seq]`), but every event write maintains them. Needs Dexie `version(5)` with the stale-tab caution in `docs/perf-boot-50k.md`, and `tests/e2e/helpers/stored-events.ts` reads the `type` index (switch it to a scan). ~15 lines, low priority. Not safe alone (9 Dec run): Dexie 4 re-adds the indexes at IDB version 51 when a stale tab on the old schema opens the database, and the boot reader accepts only exactly version 50, so it would fall back to Dexie on every boot. Recommendation: fold the index drop into the next real schema bump and make the boot reader accept ≥ 50 when the needed stores and indexes exist.
- [x] **Small: cheaper full replay (first install, import, rebuild).** 646 ms at 50k reviews in `pnpm bench`; `sha1` / `uuidToBytes` / `encodeUtf8` from `deriveCardId` are ~10%. Cache the layout-name bytes and reuse a scratch buffer. ~30 lines, maybe −5–10%. Done in #281 (cdae52e, 9 Dec): `deriveCardId` allocates less; replaying 20k cards went 141 → 83 ms.
- [ ] **Small: overlap the Capacitor snapshot chunk reads** (`packages/platform-capacitor/src/storage/sqlite-storage.ts:389`, one bridge call per 512K chars, in sequence). After 1b (which cuts the chunk count ~3x), and only with an on-device timing showing the plugin doesn't serialize the calls anyway.
- [x] **Small: test the replay worker's `{ owned: true }` hydrate** (`packages/platform-web/src/workers/replay.worker.ts:47`). Safe today because the client always goes through `postMessage` (#282 review). Done in the 17 Dec follow-ups batch.
- [x] **agy's notes on #280 (#289, 9 Dec 2026):** add a `structuredClone` guard or a comment on `CollectionState` (it holds a `ReviewLog` class now); export `ReviewLog` from `@flash/core`; `totalEvents` double counts after a snapshot plus redelivery; the property test could place duplicate events mid-stream.
- Not planned: Preact/compat for react-dom (−55 KB gz, but React 19 APIs, act-based UI tests and a full device re-check), a hand-written IndexedDB `Storage` replacing Dexie (same bytes as item 2, ~400 lines and Dexie's v1–v4 upgrades to carry), and the native chunk reads that reopen the file per chunk (#193/#201: a correctness guard on rare cloud reads, no payoff). The 40 `NOSONAR` lines are all deliberate and hide no perf work.

### UX review backlog (2026-12-04 review, not yet built)

The owner decided each item on 8 Dec (see "Decided 2026-12-08" at the top): all approved as recommended except bottom-navigation labels (not built).

- [x] After the first session three asks stack up, and the "caught up" toast covers the sync prompt. Done in #275.
- [x] Jargon on first-run screens (FSRS, layouts, reveal steps, "Linked Sources"): use plain words or a short explainer. Done in #274.
- [x] The phone study header is crowded at 320–390 px. Done in #275.
- [x] Settings is one page of about 6,000 px: group it into sections or sub-pages. Done in #273.
- [x] The dictionary is empty until packs are installed: say so and offer the install inline. Done (9 Dec): `DictionaryQuickInstall` offers the install in place.
- [x] Bottom navigation is icon-only on some widths: not built (owner, 8 Dec: icons only on narrow widths stays).
- [x] Deck options is a wall of controls (partly eased by the Advanced switch). Done in #276.
- [x] Study "Filter" is mislabelled (it picks decks). Confirmed fixed by #255 (9 Dec).
- [x] Words: "Suspend" and the toolbar are unclear. Done in #274 ("Hide from study"; the toolbar's "Deck" and "State" labels in #284).
- [x] The Courses card layout breaks on phones. Done in #276.
- [x] "Reveal more" is unexplained on first use. Done in #275.
- [x] Landscape phone study card alignment. Done in #275.
- [x] Greyed-out language checkboxes in onboarding and Settings read as broken. Done in #273.
- [x] The Import screen has large empty space. Done in #276.
- [x] Stats wording is jargon-heavy. Done in #274.
- [x] (#231) "Reset local data" leaves the `flash.advancedFeatures` choice in localStorage, and the cross-tab `storage` listener has no test. Done in 698316c.
- [x] (#233) A plain cloze switched to typing on the card, then revealed by tap before typing, still turns (nothing hidden, but untested). Already tested; ticked in #289 (9 Dec 2026).

### Deleting an archived deck (reviewer notes on the DeckDeleted PR, 6 Dec 2026)

Owner, 6 Dec 2026: Delete reaches every device, and a deck that comes back (a relinked Sheet, a starter deck re-added) keeps its old settings; only `archived` resets.

- [x] Backup and restore counts include the hidden reviews of deleted decks: `countReviews` / `countBackupContents` (`packages/core/src/backup/archive.ts`) and `reviewsKept` (`backup/restore.ts`). Count only `isReviewActive` reviews. Done in e67dafc and 6f519c4 (9 Dec).
- [x] Restoring a backup taken before a delete brings the deck and notes back with new cards; their old reviews stay hidden (older than the tombstone) and the summary does not say so. Count them under `reviewsNotRestorable`, and add a test. Done in e67dafc and 6f519c4 (9 Dec).
- [x] A note written into a deleted deck after the delete, by a device that had not seen it yet, stays as a note with no visible deck, and Browse lists it (`BrowseScreen.tsx` walks `state.notes`). Filter it out, or document it in `docs/formats/events.md`. A source runner still linked to the deck's Sheet may cause this too, and can recreate the deck. Done in e67dafc (9 Dec): Browse and MCP `search_notes` skip it; `docs/formats/events.md` documents it.
- [x] The convergence property test has no delivery order that goes through a snapshot mid-stream (serialize, deserialize, then the rest). Perf plan item 1a's round-trip property test (8 Dec 2026) is planned to cover it. Done in e67dafc (snapshot delivery in the DeckDeleted test) and #280 (round-trip property test).
- [ ] The bundle is 35 B under the 160 KB budget after this change (163,805 B in a local build): the next change to the initial chunk must find room first.

### Linking a file: put "Link this file" at the top (owner, 6 Dec 2026)

- [x] In the column-mapping step (`packages/ui/src/sources/LinkedFileMapping.tsx`, used by Link from Google Drive and by the OneDrive and Dropbox pickers), move **Link this file** to the top beside Skip, so it shows as soon as the file loads. On the tablet it sat below the clip and the owner saw only Close and Skip, so a picked Sheet was never linked. #261 made the panel scroll, but the button is still at the bottom. Keep the "Choose a note type" guard visible next to the button when it is disabled. Done in 2ed6b7c (9 Dec).

### Small code follow-ups

- [ ] Two minor agy notes on #353 (`scripts/packs/upstream-fetch.mjs`). `describeError` prints a bare `fetch failed` when IPv4 and IPv6 both fail, because it doesn't read `cause.errors`. And `fetch-upstream-packs.mjs` writes `sources.json` only after every source finishes, so a local run that fails late leaves replaced files that no longer match their recorded hash; write it after each source.
- [ ] `scripts/packs/check-pack-continuity.mjs` fails the first deploy to a Pages project that has never had one. Such a project answers `522`, not `404`, and `fetchLiveCatalog` treats only `ENOTFOUND` and `404` as "nothing live yet", so the "Refuse to drop a live pack" step exits 1 and the deploy is skipped; `allow_drop` does not help, because the fetch fails before the comparison. Seen on 13 Dec (runs 49140965614 and 49141188662). Worked around by deploying a placeholder with a `404.html` once from a laptop. A fix has to tell an empty project from an outage, or a real outage could let a dropping build through: for example treat `522` as "nothing live" only when the project's own deployments list (Cloudflare API) is empty, or let the workflow seed a placeholder deploy. Add a test for the chosen case. **Script side done in the 17 Dec follow-ups batch:** on a `522` it asks the Cloudflare API for the project's deployments and passes only when the list is empty. Owner (workflow rail): add `CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}` and `CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}` to the `env:` of the "Refuse to drop a live pack" step in `publish-packs.yml`; until then a `522` still refuses as before.
- [x] `tools/hooks/hookspath-ask.mjs` carries 8 baselined sonarjs findings (#170): four over-complex regexes, two with super-linear backtracking (`GIT_PLACE`, `GLOB_TARGET`, quadratic on repeated `.g` or `>` segments), one over-complex function, and a publicly writable temp dir in its test. Simplify the regexes without loosening what the hook asks about, port the change to the other repos' copies (root owns the canonical one), and drop the entries from `eslint-suppressions.json`. Done in #191: it matches in one pass and the lint baseline entries are gone. Porting the fix to the other repos is decided (see "Decisions needed (wave 1, #184)"); the heredoc `<<` loop is still quadratic (see "Left over from wave 2").
- [x] The OneDrive session KV key is defined once (`ONEDRIVE_NATIVE_SESSION_KV_KEY` in `packages/platform-web/src/auth/microsoft-native-session-key.ts`, exported from `@flash/platform-web/native-support`), and `secure-store.ts` imports it.
- [x] SQLite free pages are scrubbed: the phone database opens with `PRAGMA secure_delete = ON`, and the launch that first runs the secure-store migration sweep also runs `VACUUM` once (`prepareSecureStorageAtLaunch`). Not run on a device yet.
- [x] `packs/_headers` was dead in both places `scripts/build-packs.mjs` wrote it (the app's `public/packs` and the CDN's `dist-static/packs`), because Cloudflare Pages applies only the root `_headers`. The packs CDN gets its CORS headers from the root `_headers` that `publish-packs.yml` writes, and the app loads its own packs from the same origin. The file and its generator are removed.
- [x] The byte-identical starter-deck rebuild is checked only where the upstream cache exists. Run `node scripts/build-starter-decks.mjs --check` before changing the generated decks. Done: CI's `starter-decks` job (`.github/workflows/ci.yml`) already runs the check.

### Perf batch notes (PR #69, P2-P7 of the 2026-11-25 review)

- [x] `packages/core/tests/deck-organization.test.ts` "two devices' concurrent edits reach every member deck" fails on main too with seed -751377563, path "20:1:9:9" (counterexample: A sets `max_reviews_per_day` 1, B sets 200, no weights): a deck's settings don't match the merged preset. Find the merge-order bug, then pin the seed as a regression case. Fixed: an edit skipped its deck copy where the deck already held the new value (200 is the default), so A's concurrent copy won on the decks while B won on the preset. Edits now always copy the fields they change; the case is pinned in the same file.
- [x] P6: with no stroke pack installed, the recognizer's cache key is the deck-stroke count, so re-caching a character with corrected strokes keeps the old index until reload. Key it by count plus latest `updatedAt`. Fixed in #82: with no stroke pack the key is the count plus the latest deck-stroke write (a kv row that `putSingleStroke` keeps current), tested with the fake and with real Dexie.
- [x] P4: no test pins that a shared ts-fsrs scheduler stays deterministic with `enable_fuzz: true` (same inputs in a different call order give the same output). Add one before the next ts-fsrs upgrade. Added in #82: a shared scheduler with `enable_fuzz: true` gives the same results whatever the call order.
- [x] P3: only `keepSyncStateIfUnchanged` is tested; a render-count test of `useApp()` consumers on an unchanged sync tick would cover the wiring. Added in #90.
- [x] The P2 and P4 perf tests log timings but assert none, and replay 20k cards on every `pnpm test`. Shrink them or move the timings to a bench script. Done in #82: `pnpm test` now checks a read-count bound on 2k cards, and the 20k-card timings run in `pnpm bench` (`vitest.bench.config.ts`).

### Agent tooling: agy merge-gate gaps (agy's notes on PR #65, 2026-11-25)

These live in code ported from Terminal Dusk, so fix them when the four agy copies are brought to one version:

- [x] `tools/gemini/rails.mjs` `findings()`/`decide()`: a review whose tags don't start a line ("Blocker:", "**blocker**") reads as no findings and merges. Return `retry` when no tagged line is found and the answer is not "No findings." Done in #94: an answer with no tagged line that is not "No findings." now retries.
- [x] `railHits` reads only the `b/` path of `diff --git`, so renaming a rail out of its folder (say `.githooks/pre-push` to `docs/`) skips the rail audit. Check the `a/` path too. Done in #94: `railHits` checks the `a/` path of a rename too.
- [x] `tools/gemini-audit.mjs` puts a linked issue's body into agy's material without checking its author. Port Terminal Dusk's `github-trust.mjs` filter. Done in #94: a linked issue is trusted only from the owner and write, maintain or admin collaborators.
- [x] `tools/gemini/agy.mjs`: `DEEP_PATHS` defaults to Terminal Dusk's paths (the audit passes Flashcards' list, so there is no effect today), and `newerFirst` uses `localeCompare` (pinned to `en`, tooling only). Fix both or comment why. Done in #94: both fixed.
- [ ] The prepare script's shared `core.hooksPath` reaches every worktree, including a branch cut before `.githooks/` existed, which then runs no hooks. Fine once those branches merge main.

### Final review nits from the Phase 14 batch (PR #9), resolved 2026-11-22

- [x] **Anki media past the 20-per-field cap:** not a bug. `capMedia` (`model-plan.ts`) cuts each field's references to the cap before any file is resolved or stored, and every field gets as many media keys as its largest note needs. A regression test now guards it (`media past the per-field cap is dropped and never stored`).
- [x] **A failed first sync hid onboarding until a reset.** Closing "Sync my devices" while the first sync is stuck (`error`, `reconnect_required`, `upgrade_required` or `offline`) now offers onboarding (`joinGivenUp` in `emptyCollectionPlan.ts`). It is latched on that tap, never on a sync result, so nothing swaps under the pointer. Covered by an e2e test with OneDrive answering 500.
- [x] **A stale refresh token could survive a new sign-in.** A sign-in that returns no refresh token now deletes the stored one, on phones (`microsoft-secure-bridge.ts`) and on desktop (Tauri OneDrive loopback and Google loopback). A refresh that rotates nothing still keeps the current token.
- [x] **Bring my cards read oversized files before checking them.** `Files.pickFile` takes `maxBytes`. Web and Tauri check the size first, and Capacitor picks with `readData: false`, checks the size, then reads the path with `Filesystem.readFile`. A file over 300 MB is never loaded. Files under the limit are still read in full, because the importers need the bytes (the drag-and-drop path already checked `file.size`).

### Anki extras (owner accepted the proposed defaults, 2026-11-22)

- [x] **Current scheduling:** seed FSRS from Anki's due/interval/ease when review history isn't imported. Proposed: no for now, because the mapping from SM-2 state is lossy.
- [x] **`.colpkg` full backups.** Proposed: later. Bring my cards currently routes a raw `.colpkg` to the Anki importer.
- [x] **Older builds and `NoteTagsAdded`.** Builds from before `NoteTagsAdded` keep the event as unknown and don't show the tag. Acceptable before launch.

### OneDrive

- [x] **Linked OneDrive sources (PR #19, 2026-11-23):** `.csv`, `.tsv` and `.xlsx` files refresh like Google Sheets, with the column-mapping step and rename reconciliation. Real Microsoft Graph is unverified (see "Not verified"). Original brief: **linked OneDrive sources** for `.xlsx` and `.csv` files that refresh like Google Sheets sources, reusing the column-mapping step and `SourceRef.column_map`. Today the picker is a one-shot import.
- Not planned: a web fallback without the token-helper, and Microsoft's hosted File Picker v8.

## Phase 10 remainder (audited 2026-11-22)

### Done

- KRDict pack: per-sense English, POS, level, pronunciation, conjugations, Hanja (원어), homonyms, up to 3 examples per sense, and topics (see below).
- Korean search: inflected forms (irregulars included), particles and the copula, romanization, 초성, jamo prefixes, English → Korean, and romanization capped below real translations.
- Per-sense source badge, About attribution, and draw-to-lookup on Hanja.
- Add to Deck: word, Hanja, meaning, first example; POS, level and pronunciation go into Notes (the Korean vocabulary note type has no fields for them).
- **Browse without typing** (`feat/dictionary-browse`): the dictionary opens with recent lookups, levels, topics, grades, a Hanja grid and an all-words list. Lists are in 가나다 order with a 초성 jump bar and POS filters. The 한국어 → English / English → 한국어 toggle stops reading English as romanization. Grades also cover KANJIDIC2, JMdict and CC-CEDICT.
- **Hanja ↔ word links:** a word's Hanja are tappable; a Hanja lookup lists "Words written with …".

### Still open

- Moved to "Needs the owner (hands-on)": the real export check.
- Moved to "Needs the owner (hands-on)": the upstream download and measurement.
- [x] **Related, synonym and antonym links (PR #18, 2026-11-23):** parsed from KRDict and shown as links. The `SenseRelation` attribute names were checked on the 2026-11-19 export (`lemma`).
- [x] **Korean definitions (`definitionNative`) (PR #18, 2026-11-23):** now shown.
- [x] **Japanese deinflection** (`食べた` → `食べる`) and Korean-style ranking for `ja` / `zh-Hans` (PR #18, 2026-11-23).
- [x] **Owner decision, licences (2026-11-23):** 우리말샘 and Kaikki approved as optional separately licensed packs; kengdic stays out (see "Owner decisions (2026-11-23)"). Original: 우리말샘, 표준국어대사전 (CC BY-SA 2.0 KR) and Kaikki Wiktionary (CC BY-SA 4.0) are share-alike, and kengdic's licence is unclear. None goes in without the owner's OK. With one source, there is nothing for the merge pipeline (unify, rank, dedupe) to do yet.
- [x] **Owner decision (2026-11-23): deferred until after launch.** Whether to license a commercial Korean–English dataset as a premium pack.

## Owner decisions (2026-11-23)

The owner answered every overnight question on 2026-11-23. **To build** marks approved work; tick it once merged. **Kept** marks a shipped default that stays.

- [x] **#23, archived decks and language (PR #29):** archived decks no longer count toward a language. Archiving the only Japanese deck hides furigana; un-archiving brings it back. Nothing is deleted.
- [x] **#23, "add a language" control (PR #29):** synced preference `preferences.languages` (per-language last-writer-wins through `PreferencesChanged`). a Languages list in Settings, with a tick box per language. Ticking one brings its options back before any deck in it exists.
- [x] **#23, offline pack manager and Hanja/Kanji dictionary pack tabs (PR #29):** filtered by active language, with a "Show all languages" switch.
- [x] **#23, Ruby for Korean (PR #29, owner changed the default):** the dev Korean sample deck is now plain Hanja too. remove ruby for Korean and Hanja. Korean no longer switches on the Ruby toggle or the per-layout ruby selector; Chinese keeps them for pinyin, Japanese for furigana. No stored data is rewritten.
- [x] **#6/#21, tag copy (PR #26):** "nested tags" replaces "subcategories". say "tag" everywhere. "Category" appears only in one explainer line ("tags work like categories") and in the import hint where category columns become tags. **Kept:** the How tags work panel stays open by default until first dismissed.
- [x] **#20, iOS Keychain loss (PR #27):** detect it on iOS and show the same one-time notice as Android.
- [ ] **#22, macOS iCloud setup:**
  - Moved to "Needs the owner (hands-on)": the Apple developer account (signing, notarizing, entitlements and real iCloud tests). The history and decided facts stay here:
    - **Distribution: Developer ID** (outside the Mac App Store). Kept.
    - **Done (PR #27):** hide "Use iCloud Drive" on unsigned Mac builds (no entitlement), so the misleading sign-in error can't appear.
    - **Done (PR #27):** a Mac where iCloud was off at launch keeps iCloud Drive listed, with a hint to turn iCloud Drive on.
    - The macOS App ID reuses `app.flashcards.localfirst`; it must be in the same Apple team as the iOS app. Kept, for when the account exists.
- [x] **#18, provenance (PR #28):** an "App" badge, with attribution tooltips on every badge. the 춥다 and 먹다 rewording is accepted. Hand-written definitions get their own badge instead of KRDict's.
- [x] **Starter-deck gloss report (#16), applied in PR #28:** `content/starters/gloss-overrides.json`, decks at 1.1.0; four readings corrected after review (아니, 长, 呐, 地). Not reviewed by a native speaker. accept every suggested fix in `docs/starter-gloss-review.md`, applied through `scripts/build-starter-decks.mjs` (never by hand-editing the generated decks).
- [x] **Dependabot PR #4 (TypeScript 6):** merged (`05af924`).
- Moved to "Needs the owner (hands-on)": KRDict audio licence.
- [ ] **Share-alike dictionary sources. Approved:** 우리말샘 (`dict-urimalsam`, CC BY-SA 2.0 KR) and Kaikki Wiktionary Korean (`dict-kaikki-ko`, CC BY-SA 4.0) as optional, separately licensed download packs with attribution (their share-alike terms apply to those packs, not the app). 표준국어대사전 is not approved yet. **kengdic stays out** (unclear licence). **Pipeline built** (schema, attributions, UI sense badges, `parseUrimalsamJson`/`parseUrimalsamXml`/`parseKaikkiKoJsonl`, `fetch-upstream-packs.mjs`, `build-packs.mjs --full` with automatic sharding); `dict-kaikki-ko` was built locally on 2026-12-02 (40,778 entries, 2.88 MiB gzipped); 우리말샘 still needs its manual download in `.cache/upstream-open-data/urimalsam/` (see "Accounts, keys and settings"), and neither is published.
- [ ] **Commercial Korean–English dataset as a premium pack:** deferred until after launch.
- [x] **Auto-archive on PR close:** turned back on.

## Anki feature gap: owner decisions (2026-11-23)

On 2026-11-23 an agent compared the app with Anki, about 25 features. This section leaves out items already decided: raw HTML/CSS templates (the security rule), `.colpkg` and seeding FSRS from Anki scheduling (see "Anki extras" above). Ruby, furigana and pinyin already exist (`packages/core/src/parsers/`). The owner has not yet discussed card-level controls (forget, set due date, reposition, bury, flags, card info), the FSRS extras (editable steps, easy days, load balancing, simulator, answer timer) or a typed search syntax. The approved items were built on 2026-11-23 in PRs #33–#42; see "Next after the Anki-gap batch" at the end of this section.

### To build

- [x] **Automatic rolling backups (first priority of this list).** Sync is not a backup: a deletion or a bad import syncs to every device and to the cloud copy. Built in `packages/core/src/backup/` and Settings > Automatic backups (`packages/ui/src/backups/`):
  - A dated snapshot about once a day the app is used, only when the collection changed. The newest 14 are kept, plus the newest full one. A snapshot is a valid `.flashpkg` (any build imports it) with `backup/state.json`, the full state with review history, beside it.
  - Daily snapshots carry no media. They list the content hashes they use, and media cleanup must keep those. A weekly full snapshot packs the media, when it totals 100 MB or less.
  - Restore is previewed and confirmed. It appends new events from this device that bring the collection back to the backup, so it syncs like any edit. Nothing is deleted: decks and notes the backup lacks are archived. A `pre-restore` snapshot is taken first, so a restore can be reverted. Reviews made after the backup are always kept.
  - Optional copy in the sync folder (`backups/v1/<device>/day-<weekday>.flashpkg`, no media). The 7 weekday slots overwrite, so no transport needs a delete. Settings lists every device's copies for restore.
  - Web: backups live in IndexedDB and persistent storage is requested. OPFS was not used: it shares IndexedDB's quota and eviction, so it adds nothing. The off-device copies are a downloaded file and the sync folder.
  - The reminder still shows for users who don't sync. Automatic snapshots never count as a backup for it; downloading one does. "Export Backup" now writes the same format with media, so a manual backup keeps review history too.
- [x] **Check media and check database.** Built in `packages/core/src/check/` and Settings > Check collection (`packages/ui/src/check/`):
  - Check media lists stored files nothing uses and files notes or pages reference that this device lacks. A file counts as used when any note (archived too), page, deck, note type, layout, course or option mentions `media:<sha256>`. Cached spoken audio is never offered.
  - Removing unused files is confirmed. A new `MediaRemoved` event takes them out of the collection on every device (a later `MediaAdded` of the same file wins, in any order). The stored file is deleted unless a kept backup lists it; it goes once that backup rolls off.
  - An edit that starts using a file adds it again (`MediaAdded`) right after the edit, so the newer use beats a removal another device decided before the edit synced. Check media also lists used files the collection no longer lists ("Add back to the collection") and, with sync on, offers "Sync now and check again" for missing ones.
  - Check database rebuilds the collection from the event log and lists differences by area. When the log lacks history another device folded into a snapshot, it rebuilds from the saved snapshot instead and says so. After a full rebuild with differences, "Rebuild from history" saves it as this device's starting point and reloads. The log itself is never changed.
  - Not done: unused files are not deleted from the sync folder, since the transport has no delete. Empty-cards cleanup only if optional cards (below) ship.
- [x] **Optional cards (PR #34).** One rule per layout: make this card only when field X is filled (`Layout.required_field`, set in Library > deck Options > "Layouts: optional cards"). No template conditionals. A card with active reviews whose field is emptied is kept: it is hidden from Study, has only the Empty state in Browse (badge and "Empty" filter), and comes back with its schedule when the field is filled again. Reviews stay in the event log in every case. A rule on a field the note type lacks, or on a cloze layout's own text, is ignored (import drops it with a warning; the settings list flags it). Snapshots saved by older builds are re-derived on load. Stroke data from the offline packs is per device, so it can't decide which cards exist; a writing card can only depend on a note field.
- [x] **Duplicate finder across decks (PR #36)**, on the note's key field, for imported lists (HSK, JLPT) that overlap the user's own decks. Browse > Find duplicates groups notes whose key field matches after NFC, trimming and ruby stripping (`@flash/core/duplicates`), with Open, Tag "duplicate" and Archive. No merge.

- [x] **Shared deck option presets.** Built: a deck uses a preset (new cards/day, max reviews/day, target retention, FSRS weights) or its own settings, and the optimizer can pool a preset's decks. Defaults under "Decisions needed (deck presets and folders)".
- [x] **Deck folders instead of Anki subdecks.** Built: one level of folders in the Library, with "Study folder". Daily limits stay per deck.
- [x] **Deck descriptions.** Built: a plain-text description per deck, edited in deck options and shown on an overview before study. Starter decks and `.flashpkg` packages (so Family Library decks) bring one. Defaults under "Decisions needed (deck descriptions)".
- [x] **Limited rich text in the field editor.** Strict inline markup in the plain field string: `{b:…}`, `{i:…}` and `{red:…}`, `{orange:…}`, `{green:…}`, `{blue:…}`, `{purple:…}`, parsed in `packages/core/src/parsers/rich-text.ts` and rendered as React elements by `RichText.tsx`, never as HTML. It works with ruby and cloze (`{b:日本[にほん]}`, `{{c1::{b:word}}}`, `{b:{{c1::word}}}`); notes without it render as before. Answer matching, TTS, choice dedupe and draw grading ignore it; `stripRichText` is exported for the export and duplicate-finder work. The editor has a B / I / colour toolbar under the focused field, Ctrl/Cmd+B and Ctrl/Cmd+I, and a preview line. Defaults under "Decisions needed (2026-11-23 field editor)".
- [x] **Paste images into fields.** Pasting or dropping an image on an image field's drop zone in `NoteEditDialog.tsx` goes through the same `processImage` → `addMedia` path as the file picker, with the same type and size checks (`editor-paste-image.spec.ts`). Defaults under "Decisions needed (2026-11-23 field editor)".
- [x] **Find and replace across notes.** Browse > select notes > **Find and replace…** (`FindReplacePanel.tsx`, lazy). Planned in `@flash/core/find-replace` and appended as one batch of `NoteUpserted` events carrying only the changed fields, with a live count and preview. **Undo replace** puts the old text back in each field that still holds the replaced text. Defaults under "Decisions needed (find and replace)".
- [x] **Redo after undo.** Study shows **Redo** after an Undo (also Ctrl/Cmd+Shift+Z and Ctrl+Y). `redoLastUndo` (`AppContext.tsx`) records the undone review again under a new id with its original time, answer and FSRS version, so replay gives the card the schedule it had before the Undo, and re-applies the leech suspend and tag that review made. Initial bundle +0.28 KB (156.32 KB gz).
  - [x] Default: a new answer ends the redo history; redo is refused once the card has a newer review (for example, synced from another device); FSRS reviews only, practice sessions keep their one-way Undo; up to 50 entries, cleared with the undo stack after a restore. Kept as shipped (2026-11-27).

### Waiting for customer feedback

- [ ] **Recording audio.** This covers recording into a field while editing, and recording yourself during review to compare with the native audio. The owner deferred it until customers ask for it. If built, one recorder serves both uses, and recordings stay out of sync by default to save the user's quota.
- [ ] **Multiple profiles on one device**, for example a family tablet. A possible future build item, depending on feedback. Today a device holds one collection (`collection_id`); each profile would need its own event log and its own sync connection.
- **A per-deck review order and a "Newest first" order:** built only if users ask (see "Study method and card order").

### Not planned

- **Add-ons or a plugin system.** It conflicts with the no-raw-HTML rule, iOS restricts downloaded code, and a public API would need maintaining forever.
- **A public shared-deck site like AnkiWeb.** It needs an always-on server, which breaks the zero-server design. It also brings moderation work and copyright risk. Sharing stays with `.flashpkg` files, shared folders, starter decks and Family Library catalogs.
- **Image occlusion and LaTeX/MathJax.** Little value for language study.

### Export to other apps (owner approved, 2026-11-23)

No open format with media and review history is widely adopted. CSV/TSV is the common format that most apps import, but it carries no media and no history. `.apkg` is in practice the main exchange format: Anki on every platform reads it, and some other apps import it too. **To build**, in this order:

- [x] **"Export for Anki" option on CSV export.** Browse > select notes > tick **For Anki** > Export CSV. The zip holds the CSV with Anki's header lines, a `collection.media/` folder and a README. Ruby becomes Anki furigana, `media:` references become `<img>` / `[sound:]`. Plain CSV stays the default, because other apps would read those header lines as data. Defaults under "Decisions needed (Anki export)".
- [x] **`.apkg` export** of notes, media and tags. Library > a deck's Options > **Export for Anki (.apkg)**. One Anki note type per note type, one card template per layout, every card new. Defaults under "Decisions needed (Anki export)".
- [x] **`.apkg` review history (follow-up):** the `.apkg` now carries one `revlog` row per active review and each card's scheduling and FSRS memory state from replay, so a user who leaves keeps their history and intervals (`packages/core/src/export/anki/scheduling.ts`). Defaults under "Decisions needed (Anki export)".

### Next after the Anki-gap batch (2026-11-23)

In priority order. Items already recorded elsewhere in this file are only pointed to here.

1. [x] **Size headroom first.** Initial study-screen JS is about 159.3 of 160 KB gz after #42. Before the next feature lands, move something out of the initial bundle (a lazy chunk for a Library-only panel, say) and get back to at least 3 KB headroom. Done: the web platform's on-demand service getters load from one lazy `lazy-services.ts`, and code only lazy screens use was split out of modules Study imports (filter presets and lists, snapshot upgrades, HLC merge, content hashes, UTF-8 decoder, add-device link building, pack languages). Now 156.01 KB gz (4.0 KB headroom).
2. [x] **Presets, folders and descriptions in `.flashpkg` and backups.** Built: the manifest carries the presets and folders the exported decks use (`packages/core/src/import/flashpkg-groups.ts`), and restore now plans presets, folders, deck placement and descriptions (`packages/core/src/backup/restore.ts`; before, `state.json` held them but restore wrote nothing for them). Rules under "Not in `.flashpkg`" (now "Packages") in presets and folders, "Packages" in deck descriptions, and "Restore of presets, folders and descriptions" in rolling backups.
3. [x] **Rich text in duplicate keys and Anki export (#45).** `normalizeDuplicateKey` strips the markup, so `{b:학교}` matches `학교`. The Anki CSV and `.apkg` writers convert it by default with `ankiRichTextToHtml` (`packages/core/src/export/anki/rich-text-html.ts`). Plain CSV keeps the markup, the same as ruby and cloze, so it round-trips into this app; `exportCsv({ stripRichText: true })` is an opt-in that nothing in the UI sets.
4. [x] **`.apkg` review history.** The revlog item above.
5. [x] **Streaming export on native.** New optional `Files.saveStream(name, mime)` returns a `FileSink` (`write`/`close`/`abort`). Tauri asks for a save location, then appends each chunk with the fs plugin; abort truncates the file to empty; Capacitor appends to a cache file (chunks joined to about 512 KB per bridge call), then opens the share sheet. The Anki CSV zip and `.apkg` exports use it when there is no `downloadBlob` (web is unchanged); others keep `downloadFile`. The backup `.flashpkg` download is streamed too since item 8. Not run on a device: item 7 below.
   - [x] Default: cancelling the save dialog shows "Export cancelled." as a status line, not an error (`ExportCancelledError`, `packages/ui/src/export/exportCancelled.ts`), for the Anki exports, both Export Backup buttons and a snapshot's Download. Kept as shipped (2026-11-27).
   - [x] Library > Export Backup writes the same backup file as Settings (`saveFullBackupFile`: `backup/state.json` with review history, streamed on native). Before, it wrote a plain `.flashpkg` without history.
   - [x] **Backpressure (2026-11-23):** `emit` may return a promise. `AnkiZipWriter.flush()` waits for every pending one, and the `.apkg` and Anki CSV writers flush before reading the next media file, so a disk slower than the zip holds at most one media file in memory. `saveStreamedZip` returns its write queue from `emit`.
   - [x] Default: a cancelled or failed desktop export leaves an empty file at the chosen path. No `fs:allow-remove` capability was added, since the app avoids delete powers in the user's folders. Capacitor deletes its cache file. Kept as shipped (2026-11-27).
6. [x] **Missing tests:** `whenSaved()` and the reload prompt (backups), an e2e test with two image fields on one note, and the duplicate panel recompute (see that item). Done as e2e specs `rebuild-reload-prompt`, `editor-paste-two-image-fields` and `duplicate-finder-live`. The queue behind `whenSaved()` moved to `packages/ui/src/state/persistQueue.ts` and has unit tests (`persist-queue.test.ts`: whenSaved waits for a slow write, for writes queued meanwhile, and survives a failed write).
7. [ ] **Real-world checks no CI run covers:** import both exports into real Anki (desktop and AnkiDroid); backups and media check on a real phone; two-device sync of presets, folders, descriptions and `MediaRemoved` through a real cloud folder.
8. [x] **Leftovers from items 1–6 (2026-11-23), done the same day:**
   - [x] **Backup download streamed.** `packBackupStream` and `withBackupMediaStream` (`packages/core/src/backup/archive.ts`) hand each chunk to a sink and wait for it before packing more; `packBackupAsync` and `withBackupMedia` keep their one-array results. Settings > Export Backup (`saveFullBackupFile`) and a kept backup's Download (`saveStoredBackupFile`, `packages/ui/src/backups/backupRunner.ts`) go through `saveStreamedZip`: Blob parts on web, `Files.saveStream` on desktop and phones. A snapshot that already holds its media is passed on in 512 KB slices. The media itself is still read into memory before packing, as before. Not run on a device.
   - [x] **`.apkg` day anchor.** `planAnkiApkgExport` takes `tzOffsetMinutes` (minutes east), and the UI passes `-new Date(nowMs).getTimezoneOffset()`, so `crt` and due days use the offset at export. Without it (CLI, tests) the latest review's offset is used, as before.
   - Size: the initial study-screen JS is 156.03 of 160 KB gz (unchanged by this batch). The next ~0.7 KB would mean touching boot code, not just moving lazy-only code (#44).
   - [x] **Dependabot alerts 1 and 2 (glob, minimatch):** `pnpm-workspace.yaml` overrides `workbox-build>glob` to `^14.0.2` (workbox-build pinned glob 11, whose minimatch 10 was also flagged). glob 14 keeps the `globSync` API workbox-build calls; the PWA build is unchanged.
   - Moved to "Needs the owner (hands-on)": the `glib` alert.

## Decisions needed (2026-11-23 batch)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **PR #27, iOS loss marker location:** the app's SQLite database, not UserDefaults (same backup behaviour, plain TypeScript). Markers are iOS-only; Android relies on its plugin's own Keystore-loss report.
- [x] **PR #27, Mac entitlement check:** only checks that an iCloud entitlement exists, not that it names `iCloud.app.flashcards.localfirst`. A launch-probe timeout counts as unknown: Google Drive stays the default, with no "iCloud Drive looks off" hint.
- [x] **PR #28, gloss choices:** 해 stays "year (counter)" without "sun"; every numeral is labelled native or Sino-Korean; 팔 fronts get no hint. Every sense in the hand-written starter KRDict fixture (dev and tests only) now gets the App badge, not just 먹다 and 춥다.
- [x] **PR #28, existing starter decks:** devices that already loaded the 1.0.0 starter decks keep the old glosses (there is no upgrade path). Done in #83: a launch step upgrades decks seeded from an older release (see "Burn-down wave 2 follow-ups" and "Decisions needed (burn-down, 2026-11-26)").
- [x] **PR #29, Languages:** "Show all languages" is one per-device switch for the pack manager and the dictionary. Unticking a language also drops its onboarding choice. Unticking everything (with no decks) shows no language options. Cloze, Sentence and Grammar are language-neutral, so a mis-tagged neutral deck no longer counts through its fields. A Korean card that already stores ruby on a layout that hides it on the front keeps the Ruby toggle. Dev collections seeded with the old Korean sample keep its ruby.

### Leftover nits from the 2026-11-23 batch

- [x] `node scripts/build-starter-decks.mjs --check` now runs in CI as its own `starter-decks` job in `ci.yml`. The fetched sources are cached, keyed on the pinned source files. If every fetch retry fails, the job warns and skips the check; a real drift still fails it.
- [x] Every sense in the dev/test starter KRDict fixture is hand-written, so all of them now carry the App badge. The full KRDict pack keeps the KRDict badge.
- [x] PR #27: at launch on iOS, every stored secret is read once, so a secret never read between upgrade and backup gets its marker (`markStoredSecretsAtLaunch`). Not run on a device. Still open: a downgrade to a build without markers, then sign-out, leaves a stale marker (TestFlight only).
- [x] `CategoryExportPanel.tsx` comments say "tag" / "nested tags"; the export file-name fallback is `tag`.
- [x] The two local e2e flakes. `sync.spec.ts` went offline before the service worker had precached, so a lazy chunk failed and the app went blank. The test now waits for the service worker (7 of 12 failed before, 16 of 16 pass after). `phase13-onboarding` now waits for the starter deck to reach IndexedDB before reloading. That flake never reproduced, so this fix is the likely cause, not a proven one.

## Decisions needed (2026-11-23 nits batch)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Lazy chunks:** every `React.lazy` in `packages/ui` goes through `lazyWithRetry`: 2 retries (300 ms, then 1.2 s), and a retry as soon as the browser is back online. A chunk that still can't load shows "This part of the app isn't available offline yet. Reconnect and try again." with Retry, and Close on dialogs. Other errors inside a lazy part now show "This part of the app couldn't open. Try again." in place, instead of blanking the whole app. Card images and audio that can't load show nothing. Found through the `sync.spec.ts` flake: going offline before the first precache blanked the app.
- [x] **Sidebar badge** while a collection choice is pending: "Choose" (amber), tooltip "Choose a collection in Settings".
- [x] **Starter-deck CI check:** skips with a warning when every fetch of the pinned sources fails, rather than failing the job.
- [x] **`initialDrawOpen` with no CJK language:** the pad opens on Korean (Hanja).
- [x] **Furigana default:** based on the deck's language, not on whether Japanese is active anywhere in the collection.
- [x] **Typed-answer strictness with ruby:** `both` and `readings` layouts also accept the other form (see "#17" below).
- [x] **macOS temp sweep:** temp files must be at least an hour old before they're deleted.
- [x] **Dictionary shards:** loaded lazily, with an opt-in "Download all for offline" (see "Phase 10 remainder").

## Decisions needed (2026-11-23 field editor)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Pasted images, where they go:** a paste or drop on an image field's drop zone goes to that field. Anywhere else in the editor, an image with no text alongside it goes to the note's only image field; with no image field, or two or more, it is ignored. A file dropped anywhere else in the editor never opens in the browser tab.
- [x] **Pasted images, size cap:** a pasted or dropped file over 20 MiB is refused before it is read, the same cap `processImage` applies. The file picker still reads the file first.
- [x] **Rich-text syntax:** `{mark:content}` with exactly seven marks: `b`, `i`, `red`, `orange`, `green`, `blue`, `purple`. Lower case only; spans nest up to 8 deep; an empty span (`{b:}`) or an unclosed one stays literal. There is no escape for a literal `{b:x}`, the same as ruby.
- [x] **Rich text with ruby and cloze:** a span can't cut through ruby or cloze braces; the editor refuses such a selection with a hint. Inside a cloze, a span styles the revealed answer. A cloze hint shows its text unstyled.
- [x] **Palette:** red, orange, green, blue, purple, each with a light and a dark-theme shade (`.rich-*` in `apps/web/src/styles.css`). Bold renders as `<strong>`, italic as `<em>`.
- [x] **Editor:** the toolbar shows only under the focused text field, not under the pronunciation override or tags. Colours have no shortcut. Pressing the same mark on a selected span removes it; another colour on a coloured span swaps the colour. A preview line shows under any field that holds markup.
- [x] **Not changed by the rich-text PR:** Browse search (`packages/core/src/tags/browse.ts`) still matches on the raw text, so a word inside a span is found but a phrase across a span edge isn't. `.flashpkg` keeps the markup as typed; plain CSV keeps it (opt-in strip exists) and the Anki exports map it to `<b>`/`<i>`/colour (see "Decisions needed (Anki export)").

## Decisions needed (optional cards and duplicate finder, 2026-11-23)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Optional cards, empty field:** a card is made only when the field has a non-whitespace character. A card with no active review is simply not made (nothing to lose); one with reviews is kept as Empty. Undoing an Empty card's last review removes it. Empty cards count in stats history but not in the due forecast. No built-in layout has a rule, so existing collections are unchanged.
- [x] **Optional cards, scope:** the rule lives on the layout, so it applies to every deck that uses the layout (built-in layouts included), like the ruby setting. It is not per deck; the deck Options list says so.
- [x] **Optional cards, cloze:** no rule on a cloze layout's text fields. Emptying the text would change which c1/c2 variants exist, so studied cloze cards could not be kept as Empty.
- [x] **Empty-cards cleanup** (in "Check media and check database"): not built. Empty cards hold review history, so nothing is deleted; Browse lists them with the Empty filter.
- [x] **Duplicate finder, what matches:** the key field is the note type's `sortKey` field (else the first field), so two note types of one language can share a group. Keys are compared after NFC, folding full-width Latin and digits, half-width katakana and Hangul, and compatibility jamo (NFKC on those runs only; circled numbers and unit squares stay as they are), ruby reduced to one side (the base, but the Hangul side in Korean decks, so `學校[학교]` matches `학교`), trimming and collapsing inner spaces; case is kept. Notes only match within one deck language (`学校` in a Japanese and a Chinese deck is not a duplicate). Archived notes and archived decks are left out.
- [x] **Duplicate finder, scope:** "Only across decks" is on by default; unticking it also lists repeats inside one deck. The field editor's rich-text markup is stripped before comparing (`{b:학교}` matches `학교`, cloze answers included).
- [x] **Duplicate finder, actions:** Open (the note editor), Tag "duplicate" on the whole group (set-union `NoteTagsAdded`, so a concurrent tag edit is never overwritten), and Archive per note (history kept, restorable). **No merge:** cards are keyed by note id, so merging two notes' review histories would need a new event, not a cheap or safe change.
- [x] **Follow-up:** the duplicate panel recomputes every group on each state change while it is open (`DuplicateFinderPanel.tsx`). Behaviour is now pinned by `duplicate-finder-live.spec.ts` (an edit that breaks or creates a duplicate updates the groups). The code is unchanged: grouping needs the whole collection, so a per-note memo is not a small change. Revisit only if large imports feel slow.

## Decisions needed (Anki export)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **CSV columns:** GUID, note type, deck, one column per field (named after the field label, without the characters Anki forbids), tags. Header lines: `#separator`, `#html:true`, `#columns`, `#guid column`, `#notetype column`, `#deck column`, `#tags column`. No BOM, because the header lines must start the file.
- [x] **Note type column:** names this app's note type. Anki skips rows whose note type it doesn't have (it creates missing decks, not note types), so the README says to create the note type first or to use `.apkg`. The other option: leave the column out, and Anki's import window asks for a note type.
- [x] **GUID:** a note imported from Anki gets its original GUID back, so the profile it came from gets no duplicate. Anki updates it only when it arrives with the note type it has there; under another note type it is a conflict, and Anki skips it unless "Merge note types" is ticked. Other notes use their own id.
- [x] **Media file names:** `<sha256>.<ext>`, in `collection.media/` inside the zip (Anki's text import copies no media). Media this device doesn't have is left out and counted in the message. Only the importers' media types (png, jpg, webp, gif, mp3, ogg, wav, m4a) are written; any other extension counts as missing. The zip is written one file at a time into Blob parts (stored media, deflated text), so a large audio deck is never held in memory twice; the native apps still get one array at the end.
- [x] **Text as HTML:** `<`, `>`, `&`, `"` are escaped, line breaks become `<br>`, and literal `[` / `]` are written as `&#91;` / `&#93;`, so Anki's furigana filter can't turn `test[abc]` into ruby. Ruby becomes ` base[reading]`. A space of the text right before a base is written `&#32;` (Anki consumes the literal space as the base marker), and a space inside a base is `&#160;`.
- [x] **Tags:** spaces inside a tag become `_` (Anki separates tags with spaces); `::` hierarchies are kept.
- [x] **Rich text:** the Anki CSV and `.apkg` writers convert the field editor's markup by default (`ankiRichTextToHtml`, `packages/core/src/export/anki/rich-text-html.ts`): `{b:…}` to `<b>`, `{i:…}` to `<i>`, colours to `<span style="color: #xxxxxx">`; text stays HTML-escaped and ruby, cloze (`{{c1::<b>word</b>}}`) and media keep working. Plain CSV keeps the markup as typed, the same as ruby and cloze, so it round-trips through `buildEventsFromCsv`; `exportCsv` has an opt-in `stripRichText: true` for a copy other apps will read (nothing in the UI sets it yet). `.flashpkg` keeps it too.
- [x] **Anki colours:** the light-theme shades of `.rich-*` are written inline: red `#dc2626`, orange `#c2410c`, green `#15803d`, blue `#2563eb`, purple `#7c3aed`. The dark-theme shades are not exported, because Anki fields carry no theme.
- [x] **Anki cloze hints:** markup inside a cloze hint (`{{c1::a::{b:hint}}}`) is converted like the answer. Anki inserts the hint's HTML as is, so a hint with markup shows styled in Anki but unstyled in the app. Kept as is: the hint is still converted.
- [x] **`.apkg` format:** the legacy `collection.anki2` (schema 11) plus the JSON `media` map. Every Anki since 2.1 (desktop, AnkiDroid, AnkiMobile) imports it; the newer `anki21b` needs zstd and protobuf writers for no gain here.
- [x] **`.apkg` ids:** a note type imported from Anki gets its Anki id back (and its card types keep their Anki order), so in the profile it came from Anki can update those notes while the note type's fields and card types are unchanged. The export message says so when the package has notes from Anki. Other note types and all decks get ids hashed from this app's ids, so a second export of the same deck matches them in Anki. Note and card ids count up from the export time. GUIDs follow the CSV rule above.
- [x] **`.apkg` templates:** one card template per layout enabled in the exported decks (all layouts if none is enabled). The front shows the front fields (`{{kanji:…}}` when a layout hides furigana on the front, `{{furigana:…}}` otherwise), typed layouts add `{{type:…}}`, the layout's spoken field gets `{{tts …}}` on the front or the answer, following when the layout speaks. Choice, listen and draw layouts become plain flip cards. A note type with a cloze layout becomes an Anki cloze note type with only that template, and the message warns when other layouts were dropped.
- [x] **`.apkg` cards:** all new, in note order; suspended cards stay suspended. Parent decks are created for `::` names. Superseded by the review-history lines below, except for cards with no active review.
- [x] **`.apkg` review history on by default:** `includeReviewHistory` defaults to true. The deck's Options menu runs the export straight away and has no dialog, so there is no "Include review history" tick; the message says how many reviews came along.
- [x] **`.apkg` revlog rows:** one per active review (undone ones left out), in replay order `(reviewed_at, hlc, review_id)`. The id is the review time in ms, moved up 1 ms past the previous row on a collision. `ease` is the rating, `ivl` / `lastIvl` are days or negative seconds for (re)learning steps, `type` is 0 learn / 1 review / 2 relearn from the state before the answer. No type 3 (filtered) rows: practice answers (`PracticeRecorded`) never reach FSRS here, so they are left out. `time` is the answer time capped at 60 s (Anki's default `maxTaken`). `col.conf.schedVer` is 2, so Anki (and this app's importer) reads learning eases as 1-4.
- [x] **`.apkg` card scheduling:** from replay. Learning and relearning cards are queue 1 with `due` in epoch seconds and `left` from the remaining ts-fsrs steps (1m 10m / 10m, the same as the exported deck options); review cards are queue 2 with `due` as a day number relative to `crt`, counted in the user's study days. A relearning card's `ivl` is its stability rounded, an approximation (its interval only at 90 % retention). `factor` is 2500 once a card has reached review, else 0; Anki's FSRS ignores it. `cards.data` is `{"s","d","dr","decay","lrt"}` (s to 4 places, d to 3, dr to 2, decay to 3 from `w[20]` or the FSRS-6 default 0.1542, `lrt` the last review in Unix seconds), which current Anki reads as the FSRS memory state. `dr` is the deck's current retention.
- [x] **`.apkg` crt:** the start of the user's current study day, in one collection-wide offset (the latest active review's, else UTC) and `preferences.day_start_hour` (deck overrides ignored). `col.conf` gets `rollover` and `creationOffset` (minutes west), so Anki's "today" for the package is 0 and its importer's `source_today - target_today` shift lands review cards on the right day in any time zone.
- [x] **`.apkg` Empty and buried cards:** a card marked empty (optional card whose field was cleared) is exported new, without its history. The app has no stored bury (sibling burying is worked out per day), so nothing is exported buried. When two cards share one Anki ord (a cloze note without markers), the one with more reviews keeps its history.
- [x] **`.apkg` writer:** SQLite is written with sql.js in a short-lived Web Worker, reached through the existing lazy Anki service (`AnkiPackageReader.writeCollection`) rather than a new platform getter, so the study-screen bundle doesn't grow. A write that fails or doesn't answer within 5 minutes is stopped with an error. The package is streamed like the CSV zip and downloaded as `application/octet-stream`.
- [x] **Importer:** `[ ] { } |` written as entities (`&#91;`, `&#124;`, …) in an Anki field never form ruby or cloze, as in Anki. They come back as the literal characters when that changes no ruby or cloze (so `test&#91;abc&#93;` stays `test[abc]`), and as fullwidth lookalikes (`［］｛｝｜`) when it would (`漢字&#91;かんじ&#93;` becomes `漢字［かんじ］`).

## Decisions needed (find and replace)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Scope:** the notes selected in Browse (select-all takes the visible list). Only text fields are searched (`text`, `reading`, `rich`), one field or all of them. Tags are not searched; the tag manager renames tags.
- [x] **Media stays safe:** image and audio fields are never searched, and `media:<sha256>` references inside a text field are never matched or changed.
- [x] **Literal by default:** case-insensitive, with **Match case** and **Regular expression** (JavaScript syntax, `$1` / `$<name>` / `$&` in the replacement). Ruby, cloze and rich-text markup are searched as typed, so a replace can change markup. A zero-length match (`^`, `x*`) replaces nothing. Find and replace text are NFC-normalized.
- [x] **Undo:** one level, for the last replace while the panel is open. A field edited since (here or synced in) keeps its new text. Not the study undo stack.
- [x] **Linked decks:** notes in decks fed by a Sheet, folder or package are changed too, with a warning that the next refresh may bring the old text back.
- [x] **Provenance:** a replace leaves the note's provenance as it is (the note editor marks edited notes as reviewed).

## Decisions needed (deck presets and folders)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Migration:** existing decks keep their own settings. No "Default" preset is created; a deck joins a preset only when the user picks one.
- [x] **What a preset holds:** new cards/day, max reviews/day, target retention and FSRS weights. New card order, layouts and the study-day start stay per deck.
- [x] **Limits:** each deck in a preset gets the preset's limits on its own count (20 new/day means 20 per deck), as in Anki. There is no pooled limit for the whole preset or folder. The app copies the preset's limits and retention into each member deck's own settings (ordinary `DeckSettingsChanged` events), so the study queue never reads presets.
- [x] **Weights:** a preset without optimized weights leaves each deck its own weights; the first pooled optimization sets the same weights on every deck in it. The pooled optimizer needs the usual 400 eligible reviews, counted across the preset's decks. Its "Current" estimate scores each deck with the weights it uses today, and it warns when the decks use different weights.
- [x] **Applying a preset:** joining a preset copies all its values into the deck; an edit copies only the fields it changed. Changing retention or weights writes one new FSRS parameters version per deck for future reviews. Existing due dates change only if the optimizer's "Reschedule existing cards" box is ticked.
- [x] **FSRS versions from presets** are numbered `time in ms × 1000 + a device number` instead of "active + 1", so two devices copying at once never write the same version and neither copy is lost. The optimizer's "Saved … as FSRS parameters v…" message then shows a long number for such decks.
- [x] **Leaving or deleting a preset:** the deck keeps the preset's limits and retention as its own settings.
- [x] **Deletes are final:** a deleted preset or folder never comes back, even if another device edited or renamed it later at the same time. Deleting writes nothing per deck, so a concurrent move of a deck to another folder or preset still stands.
- [x] **New presets:** "Save these settings as a preset" copies the deck's limits, retention and weights; a preset made in the Library panel starts at 20 / 200 / 0.90.
- [x] **Folders:** one level. With no folders the deck list looks as before; once one exists, unfiled decks show under "Not in a folder". Deleting a folder leaves its decks unfiled. "Study folder" is one session over the folder's decks (shown as a Study filter), each deck with its own limits.
- [x] **Packages:** `.flashpkg` export writes the presets and folders the exported decks use (`manifest.presets`, `manifest.folders`, `decks[].preset_id`, `decks[].folder_id`; all optional, so older packages stay valid and older builds ignore them). Import never overwrites what the user has. Each package preset or folder resolves once: a live one with the same id is used as it is; else a live one with the same name (trimmed, exact match, first by name then id); else none if this collection once deleted that id (a delete is final); else a new one with the package's id and values. A deck the import creates joins the preset and folder; joining copies the preset into the deck as the Library does (limits, retention, shared weights). An existing deck never joins a package preset, since that would overwrite the limits, retention and weights the user tuned on it; it joins a folder only if it never had a folder assignment, even a cleared one. Saves an import writes are marked `from_package`: per field, any preset or folder save the user wrote wins over every package save, whatever their HLCs (as for descriptions), so an import on a device that has not synced the user's edits never overwrites them. Package weights must be a 17, 19 or 21 vector inside the FSRS-6 model bounds, or the preset comes in without them.
- [x] **Packages, name match:** a package preset named like one of the user's (for example two "Daily" presets) joins the user's, with the user's values, rather than adding a second preset with the same name. Matching uses what each device has: two devices that import before syncing can resolve a name differently and leave one extra preset with the same name.
- [x] **Catch-up:** after each sync, and when the Library opens, the app compares every deck in a preset with the preset and copies the preset into any deck that differs. This heals a deck that joined during an edit elsewhere, a retention copy racing a weights copy, and an older build editing a member deck (the preset wins). It writes only real differences, and devices that agree on the preset write the same values.
- [x] **Bundle:** initial study-screen JS 156.43 KB gz before, 156.63 KB after. The 0.2 KB is the post-sync catch-up trigger and lazy-chunk names; presets, folders, the catch-up itself and their UI load with the Library or after a sync.

## Decisions needed (deck descriptions)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Plain text only**, up to 2,000 characters, line breaks kept. Markup is shown as typed, never rendered. The limited rich text from the field editor item could be reused later.
- [x] **Stored as its own event, not a `Deck` field:** `DeckDescriptionChanged` is log-retained and folded on demand, like the Study Set events, so the study-screen bundle does not grow and older builds keep the events. Last writer wins per deck; an empty description clears it.
- [x] **Starter decks** use the catalog's description (for example "Beginner (level A) Korean words from the NIKL learning vocabulary list…"). Starter decks added before this build get none; there is no backfill.
- [x] **Packages and backups:** `.flashpkg` export writes the deck's description in the manifest. Import fills it only for a deck that never had a description event, so a package update never brings back a description the user cleared. Package and starter descriptions are marked as such, and any description the user wrote or cleared wins over them, even from a device that has not synced the user's text yet. A Family Library `index.json` entry's own description is not copied; the deck description comes from the package manifest. A restore from backup writes the backup's description (or a clear) as the user's own text, so it wins over package descriptions.
- [x] **Overview:** only decks with a description show it. Study on any other deck starts at once, as before. "Study folder" and "All decks" skip the overview.

## Decisions needed (rolling backups, 2026-11-23)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **How many and how often:** keep 14 snapshots. A new one when the newest is 20 hours old and the collection changed. The first check runs 8 s after launch, then hourly and when the app returns to the foreground.
- [x] **Full snapshots:** weekly, only when media totals 100 MB or less (the `.flashpkg` import cap). Above that every snapshot is daily, and the media store and the sync folder hold the files. The newest full snapshot is kept even when older than the 14.
- [x] **Restore mechanism:** new events that move the collection to the backup, not a separate collection. Decks and notes the backup lacks are archived. Reviews made since are always kept: the "Also undo the reviews made after this backup" option was removed, because undoing those reviews could not itself be reversed. Not restorable: a review undone after the backup, pages the backup lacks (pages have no archive), Study Sets and practice sessions, and deck fields added after this PR.
- [x] **Reset keeps backups:** "Reset Local Device Data" leaves the backups on the device, so a reset can be undone, and keeps the images and audio a kept backup lists, so a daily snapshot restores whole. There is no "Delete all backups" button yet. Settings > Automatic backups says when no kept snapshot holds the media.
- [x] **Pre-restore snapshots:** kept apart from the rolling 14, newest 3 only. The backup being restored is never pruned to make room.
- [x] **Wrong clocks:** a snapshot stamped more than 10 minutes in the future is ignored for "due" and for the kind, and is pruned first.
- [x] **Low storage:** old snapshots are pruned only after a new one is stored. On web a snapshot is skipped when `navigator.storage.estimate()` leaves less than twice its size plus 50 MB free. Phones and desktop have no reliable free-space figure (the WebView estimate doesn't count the SQLite file), so there, after a failed snapshot, only daily snapshots (no media) are taken until one succeeds. A skipped or failed snapshot never touches the event log; Settings shows the last error until the next snapshot succeeds. A snapshot still running after 10 minutes with the app visible is stopped before it stores, prunes or copies anything (hidden time does not count, and a hidden tab starts no automatic snapshot).
- [x] **Restore and other devices:** when sync is connected, a restore pulls first. The confirmation says edits on a device that has not synced yet may survive it. The study undo stack is cleared after a restore.
- [x] **Backup files are checked:** `backup/state.json` is validated (Zod, `@flash/content-schema/backup-state`) before a preview; a malformed value rejects the whole backup.
- [x] **Phone storage:** archives sit in 1 MB chunks (`backup_chunks`), so no single SQLite parameter carries a whole backup. A failed write removes its chunks, and chunks without a backup row are swept when the backups are first opened after launch. Snapshots are zipped on the main thread in steps (fflate's async zip needs a `blob:` worker, which the CSP refuses).
- [x] **Sync-folder copy:** off by default. One copy per device per weekday, without media. A restore from the sync folder needs the media in the sync store, or in the full snapshot of the device it came from.
- [x] **Web storage:** IndexedDB with `navigator.storage.persist()`, requested by the backup check at launch, no longer by `AppContext` directly. When the browser refuses, Settings warns that backups can be cleared, and a one-time notice says so outside Settings (not shown when sync is connected).
- [x] **Downloads:** "Download" on a daily snapshot adds the media from this device to the file. Downloading counts as a backup for the reminder.
- [x] **Restore of presets, folders and descriptions:** a restore brings back each backup preset and folder with its name and values, puts every backup deck back in its preset and folder (or none), and writes the backup's description (or a clear). A preset or folder deleted since the backup can't come back under its id (deletes are final), and a preset's weights can't be cleared, so those come back as a new preset or folder with an id derived from the old one. Presets and folders made since the backup stay (nothing is deleted); the backup's decks just leave them. The confirm step counts these under "other settings".

## Decisions needed (check media and check database, 2026-11-23)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Removal is an event:** `MediaRemoved` is a new event type, so removing a file reaches every synced device. Older builds keep the event unapplied and still list the file. A snapshot an older build wrote is folded on load; if that build also saw the same file added again after the removal, the re-add is lost (rare).
- [x] **What counts as used:** any `media:<sha256>` anywhere in notes (archived ones too), pages, decks, note types, layouts, courses and options. Spoken-audio caches are never offered for removal.
- [x] **Backups win over cleanup:** a file a kept backup lists stays on the device after removal from the collection, until that backup rolls off.
- [x] **Sync folder:** removed files stay in the sync folder (no delete in the transport). A device that downloads the history before the removal may store the file again; Check media there removes it.
- [x] **Rebuild from history:** offered only after a full rebuild finds differences. It rewrites this device's local snapshot and reloads, without touching the event log or other devices. No automatic check runs at launch. The reload waits for this tab's queued writes. Other open tabs of the same device show a "Reload now" prompt instead of reloading, so an open draft is not lost, and from then on they stop syncing and their edits write no snapshot over the rebuild. The rebuild and the compare run in steps, so the screen keeps responding.
- [x] **Re-add on edit:** every edit that starts using a `media:` file emits one `MediaAdded` for it, even when the file is still listed (one small event per newly used file). If the code for it or a stored-file lookup fails, that re-add waits and is tried again on the next edit or sync, three tries at most; after that Check media's "Add back to the collection" covers the file.
- [x] **Snapshots from before media removal:** the collection snapshot format is now version 2. A version 1 snapshot with media is not used to start a new device from the cloud (the segments are replayed instead), and at launch this device replays its own log instead when the log is complete. Otherwise the version 1 snapshot is used, and saved again as version 2 right away so later launches don't read the whole log first. Loading it gives an add record at its newest change for each file: a removal decided after the add but before that snapshot, arriving late, then keeps the file here while a full replay drops it (the safe side: nothing a note uses is lost).

## Leftover nits and known limitations

### #17 Ruby for Anki `kana:` / `kanji:`

- [x] Typed answers accept what the layout shows: `both` or no flag accepts the bases or the readings (so kana alone passes), `readings` accepts the readings or the bases, `bases` accepts bases only. The one place to make this stricter is `rubyReductions()` in `answer-match.ts`.
- [x] `matchTypedAnswer` has tests (`ruby-display.test.ts`): no ruby, each flag, romaji, alternates, pinyin and the "Expected" text.
- [x] Choice dedupe and draw grading use the layout's ruby flag. Still on bases: the deck-level stroke coverage in the Library, which has no layout.
- [x] Browse search matches a phrase across ruby groups in all readings or all bases (`わたしはにほん`, `私は日本`); a mix of the two doesn't match.

### #18 Dictionary

- [x] An exact `altForm` (or reading) hit now counts toward the guessed-lemma cap.
- [x] Only hits in allowed packs count toward the cap.
- Moved to "Needs the owner (hands-on)": the upstream download and measurement.
- [x] The `SenseRelation` attribute is `lemma` in the 2026-11-19 export (all 32,792 relations), and antonyms are typed `반대말`, which the parser now maps.
- [x] **To build (owner, 2026-11-27): a dictionary speaker button that uses device TTS; KRDict audio stays out.** **KRDict audio licence: researched 2026-11-23, unclear, so audio stays out.** KRDict's copyright policy (https://krdict.korean.go.kr/eng/kboardPolicy/copyRightTermsInfo) puts text under CC BY-SA 2.0 KR (commercial use allowed, attribution and share-alike), which matches `packages/core/src/dictionary/licenses.ts`. Sounds and pronunciations are excluded from that grant: commercial use and modification are set per file, and no machine-readable flag or bulk audio download was found (the Open API has a `multimedia_info` link, unconfirmed without a key). To use it, the owner would need written confirmation from NIKL, or separately licensed audio. The dictionary has no speaker button yet, so the TTS fallback is not wired either. Done in #138: the dictionary has a speaker button that speaks the headword through the existing TTS chain, hidden without a voice.
- [x] The speaker button shows when cloud TTS is configured but `platform.createTtsProvider` is missing and only a language-key clip is cached, so a press stays silent (#138). Also, `SpeechWarning` shows the shared `lastAudioWarning`, so a study-card failure can appear in the dictionary. Done in #147: the speaker plays cached clips without a TTS provider, and audio warnings are scoped so a study-card failure no longer shows in the dictionary (the remaining edges are in "Left over from the overnight run 2026-11-28").

### #19 Linked OneDrive sources

- [x] The 4 SonarCloud items: `handleApplyReconciliation`, `linkOneDriveFile` and `refreshSingleOneDriveSource` are split into helpers. The OneDrive refresh loop stays one file at a time on purpose (downloads of up to 50 MB, Graph throttling) and carries `NOSONAR (S9382)`. The complexity counts were done by hand; Sonar hasn't been run on it.
- [x] **Unlink syncs** through a new `SourceUnlinked` event, for Google Sheets, Google Docs, OneDrive and `.flashpkg` URLs. It shares the last-writer-wins slot with `SourceLinked`, and builds that don't know it keep it as unknown and fold it in when they load a snapshot. Folders and catalogs stay per device. Known gaps: a relink recorded by another device before it receives the unlink wins; builds without the event keep re-listing the source; a `.flashpkg` subscription saved on another device isn't pruned.
- [x] Refreshing or applying to an archived deck shows a "Deck archived" pill, and Refresh all lists it under "Not refreshed". Google Sheets on archived decks are no longer refreshed at all, the same rule as OneDrive. Linked local folders now skip the `.csv`/`.tsv`/`.xlsx` files of an archived deck too (a `deck_archived` warning, read again after a restore), and Apply & Import on one keeps the prompt and asks for a restore first.
- [ ] Real Microsoft Graph is unverified.
- [x] `.xlsx` links on phone and Tauri shells show a "Can't read here" pill and are listed under "Not refreshed". No error banner.

### Linked Google Drive files (Android testing follow-up, 2026-11-25)

- [x] **"Link from Google Drive"** (was "Link Google Sheet / Doc") picks Sheets, Docs, and `.csv` / `.tsv` / `.xlsx` / `.flashpkg` files with the same Picker and `drive.file` scope (web, Capacitor and Tauri through `picker.html?mode=drive_files`). Table files get the column-mapping step and refresh like linked OneDrive files (read-only, first-field matching, rename reconciliation, `md5Checksum` change check, 50 MB cap); a `.flashpkg` re-imports when it changes. Code: `packages/ui/src/sources/googleDriveFileSource.ts`, `packages/platform-web/src/sources/google-drive-files.ts`.
- [x] **Platform-aware Sources copy:** the description and the empty-list hint list only the providers available in this build (`sourceProviders.ts`). Dev builds (`isDevMode`) show missing providers (Google, OneDrive, Dropbox, the Picker key) as disabled buttons naming the env var; production builds hide them.
- [ ] Real Google Drive is unverified for plain files: the Picker MIME filter (especially how `.flashpkg` and Windows `.csv` uploads are typed), `alt=media` CORS from the Capacitor WebView, and `drive.file` access on a second device. Hosted `picker.html` (`mode=drive_files`, with CSP-safe external `picker.js`) is deployed at `https://flashcards-localfirst-dev.yodc.workers.dev/picker.html` and confirmed opening Google Picker from Windows Tauri.
- [x] `LinkedFileMapping.tsx` and `OneDriveLinkMapping.tsx` merged: `OneDrivePickerPanel.tsx` now uses `LinkedFileMapping.tsx` and `OneDriveLinkMapping.tsx` is removed.
- [x] Linking a `.flashpkg` from Drive now checks the free-tier deck limit against every new deck the package adds before storing media or emitting events (`pullDrivePackage` in `googleDriveFileSource.ts`).
- [x] Sign-in is checked per refresh; "Refresh all" skips Drive files (like Sheets) while Google is disconnected, without a row message. Done in #80: Refresh all lists a disconnected Drive file with a row message. Sheets and Docs still skip it silently (see the wave 2 follow-ups).

### #20 Sync and devices

- [x] The AppContext comment says Keystore/Keychain, but the notice is Android-only. Fixed in PR #27.
- [x] While a collection choice is pending, the sidebar badge reads "Choose" (amber, tooltip "Choose a collection in Settings") and opens Settings. Pull-to-refresh still syncs and asks again.
- [x] An answered collection choice latches: a sync that started before the answer drops its stale "choice required" result.
- [x] A local `DeckCreated` that carries an explicit `new_card_order` for a deterministic deck id (starter, sample, Anki, inbox) can beat a per-deck order set on another device under last-write-wins, when both create the deck offline (#136). Fix: `DeckCreated` settings lose to any `DeckSettingsChanged`. Done in #146: `DeckCreated` settings lose to any `DeckSettingsChanged` (a snapshot written before #146 still hydrates with the old rule, see "Left over from the overnight run 2026-11-28").

### #21 How tags work

- [x] The Browse guide reappears after the tag manager closes. Fixed in PR #26.
- [x] Heading level in the tag manager panel. Fixed in PR #26.
- [x] The import hint shows even when there is no tags column. Fixed in PR #26.
- [x] No phone-width (320-360 px) test. Fixed in PR #26.

### #22 macOS iCloud Drive

- [ ] No `NSFileCoordinator`, and a directory walk instead of `NSMetadataQuery` (untested on a Mac). Not attempted: it needs `block2`, a run loop and a real Mac to test. The iOS Swift plugin is the model.
- [ ] Placeholder timestamps are still approximate, because the `.icloud` property list holds no modification date. **Size fixed:** a placeholder reports the real size from `NSURLFileSizeKey` (binary or XML plist), or 0 if it can't be read. It's unconfirmed that real macOS placeholders store the key this way.
- [x] Stale temp files are swept at each listing: only `.flashcards-tmp/<digits>-<digits>.tmp` (and its placeholder), at least an hour old. Rust unit tests pass on Windows; the macOS build is checked only by CI.
- [x] `docs/native-shells.md` lists four app commands; there are now five (add `icloud_supported`). Fixed in PR #27.

### #23 Language-aware menus

- [x] The built-in Cloze and Sentence note types tag their fields ja/en Fixed in PR #29., so Korean and Chinese cloze/sentence decks wrongly activate the ja/en options.
- [x] New flip layouts get `hide_furigana_on_front: true` only for a Japanese deck that isn't typed or draw mode. Stored layouts are unchanged.
- [x] `useActiveLanguages` shares one module-level import, which resets if the chunk fails to load.
- [x] An explicit `initialDrawOpen` shows the draw pad even with no CJK language active; the pad defaults to Korean (Hanja). No caller passes it today.

### Unverified overall

- [ ] On-device QR scans and Android/iOS deep links (Windows Tauri cold/warm `flashcards://add-device` verified 2026-11-24).
- [ ] Real iCloud sync and signed Mac builds.
- [ ] Real Graph/OneDrive.
- [ ] Real Dropbox App Folder OAuth + Linked Sources on web, Capacitor (`flashcards://oauth/dropbox`), and Tauri (`http://127.0.0.1:53682`). Only faked endpoints have been tested (`docs/setup-dropbox.md`).
- [ ] The Capacitor shell was not run interactively for #23 (Windows Tauri release verified 2026-11-24).

## Cross-platform gaps found on device & code review (2026-11-23)

Observed while bringing up the Capacitor Android debug build on a Pixel 9 Pro and auditing the platform adapters (`platform-capacitor`, `platform-tauri`, `platform-web`, `apps/web`, `apps/mobile`, `apps/desktop`).

### Native Device TTS (missed in initial build plan)

- [x] **Android native `TextToSpeech` bridge (`deviceSpeech`).** Added `AndroidTtsPlugin.java` (registered in `MainActivity.java`) and `CapacitorDeviceSpeechPlayer` (`packages/platform-capacitor/src/audio/native-device-speech.ts`), wired on Android in `bootCapacitorPlatform`, plus `DeviceSpeechPlayer.onVoicesChanged` so `SettingsScreen.tsx` refreshes voices without touching `window.speechSynthesis`. Launch init, `voicesChanged`, `isAvailable`, and `getVoices` verified on Android 16 (`SM_X400`, 2026-11-24); audible `speak()` check pending unlocked device test.
- [x] **Misleading error when `deviceSpeech` is unavailable.** `useAudioController.ts` now forwards `speechRes.message` on `unavailable` / `error` so `runTestTtsVoice` shows the real reason.
- [ ] **iOS `AVSpeechSynthesizer` vs. `WKWebView` `speechSynthesis`.** `WKWebView` exposes `window.speechSynthesis`, but behaviour under the iOS hardware silent switch, `voiceschanged` timing, and `localService` reporting has not been verified on a real iPhone; consider wrapping `AVSpeechSynthesizer` if `WKWebView` misreports local voices or respects the mute switch.
- [ ] **Desktop (Tauri) `speechSynthesis` on Linux WebKitGTK.** `platform-tauri` inherits `WebDeviceSpeechPlayer` too; Linux WebKitGTK builds without `speech-dispatcher` (or missing OS voice packages) have no `window.speechSynthesis` voices.

### Android (`apps/mobile/android`, `@flash/platform-capacitor`)

- [x] **Android hardware/gesture Back button.** Added `PlatformServices.onBackButton` (`createBackButtonSource` in `packages/platform-capacitor/src/native/plugins.ts`) and wired `ScreenRouter` (`FlashcardsApp.tsx`) to close the topmost open `<dialog>` / modal, else return to the Study tab, else minimize the app. Not yet run on a device.
- [ ] **Soft keyboard resize & Android 15/16 edge-to-edge (`targetSdkVersion = 36`).** Added `android:windowSoftInputMode="adjustResize"` in `AndroidManifest.xml`; still verify on device that typed-answer study, Browse search, and the note editor toolbar aren't covered by the soft keyboard, and verify `env(safe-area-inset-*)` padding in `AppShell.tsx` under gesture navigation and cutouts.
- [ ] **Verify reminders survive a reboot (`@capacitor/local-notifications`).** `local-notification-reminders.ts` schedules inexact `allowWhileIdle` alarms when the app opens. `dumpsys package` on Android 16 (`SM_X400`, 2026-11-24) confirmed `LocalNotificationRestoreReceiver` is registered for `BOOT_COMPLETED` / `LOCKED_BOOT_COMPLETED` with `RECEIVE_BOOT_COMPLETED` granted; still verify an actual scheduled reminder survives a device reboot.
- [x] **Export temp files accumulate in `Directory.Cache`.** `saveAndShareFile` and `openSaveStream` now write into `Directory.Cache/flashcards-exports/` and `bootCapacitorPlatform` sweeps leftover files from previous sessions in the background at launch (`sweepExportCache`).

### All native shells (Capacitor + Tauri)

- [x] **Disable PWA Service Worker (`sw.js`) inside native shells.** `VitePWA` now sets `injectRegister: null`; `apps/web/src/main.tsx` registers `/sw.js` only on pure web/PWA production builds and unregisters any leftover Service Worker when `Capacitor.isNativePlatform()` or `__TAURI_INTERNALS__` is detected.

### iOS (`apps/mobile/ios`, `@flash/platform-capacitor`)

- [ ] **`Info.plist` App Store / TestFlight readiness & `audioSession` check.** Added `ITSAppUsesNonExemptEncryption = false` to `apps/mobile/ios/App/App/Info.plist`. `navigator.audioSession.type = 'playback'` in `WebAudioPlayer` (`web-audio-player.ts`) still needs verification on a physical iPhone in `WKWebView` against the hardware silent switch.

### Desktop (`apps/desktop`, `@flash/platform-tauri`)

- [x] **Background study reminders.** `boot.ts` (`platform-tauri`) uses `studyReminderDelivery: 'while-app-runs'` because `tauri-plugin-notification` cannot schedule OS notifications after quit (documented in Settings, no tray/daemon scheduler planned yet). Decided 2026-11-28: keep `while-app-runs`. Owner in chat: "I approve all your recommendations".
- [ ] **Linux WebKitGTK media codecs & keyring availability.** `<audio>` playback of MP3/M4A clips on Linux depends on host GStreamer plugins (`gst-plugins-good`/`bad`/`ugly`), and Linux without Secret Service (GNOME Keyring/KWallet) falls back to SQLite token storage with a Settings warning; neither Linux runtime has been smoke-tested on a real machine.
- [x] **Gate Tauri store builds on `VITE_STORE_LICENSE_KEYS` before a Mac App Store or Microsoft Store build ships (#87).** Today Tauri accepts licence keys whenever a public key is set; only Capacitor checks the flag, and store builds are in-app purchase only (#74, App Store guideline 3.1.1). Done in #157: Tauri refuses licence keys unless built with `VITE_STORE_LICENSE_KEYS=true` (default off); see "Decisions needed (overnight 2026-11-28)".

### Web / PWA (`apps/web`, `@flash/platform-web`)

- [ ] **Non-Chromium browser limits (Safari / iOS Safari / Firefox).** Local Folder Sync (`showDirectoryPicker`) is Chromium-only; Safari/iOS WebKit can evict unpersisted IndexedDB after 7 days without interaction when `navigator.storage.persist()` is refused (Home Screen install + sync/download reminders mitigate this); iOS Safari `speechSynthesis.getVoices()` commonly returns `[]` until `voiceschanged` or a user gesture, and `localService` reporting varies by browser/OS.

## Starter-deck content (Android testing follow-up, 2026-11-25)

- [x] **No licence credit on starter cards (decks 1.2.0).** The vocab layouts reveal `example` + `notes` last, so every starter card's "third side" showed only a credit line. The build now leaves `notes` for learner content (the Mandarin deck's "Also read: …"; empty otherwise) and fails if a credit lands in `notes` or `example`. Credits are deck-level: each deck description ends with a "Credits: …" line, Settings > About & Open Data Licenses lists every starter source with its licence attribution and changes (`packages/ui/src/packs/starterSourceCredits.ts`), and `THIRD-PARTY-NOTICES.txt` keeps the full notices. Per-note provenance (`meaningSource`, `meaningEdited`) is metadata in the generated module, not a field, and is not copied into events. Reasoning per licence: `content/starters/README.md`.
- [x] **Clean up the old credit on decks seeded before 1.2.0.** There is no starter update path: seeding happens once, at onboarding (`startOnboardingDeck`), and `presetCatchUp.ts` is about deck-option presets, not deck content. Existing users keep the credit line in Notes (and the 1.0.0 glosses, see PR #28 above). A future update step would, per starter note, emit a `NoteUpserted` that clears `notes` (or leaves "Also read: …") **only when the field still exactly equals the old generated credit**. The old text is reproducible from `meaningSource`/`meaningEdited` (formats in `content/starters/README.md`). It must merge with any user edit (only that field changes, timestamped now) and run once per deck version (`DeckCreated.source.package_version`). Owner decision: build this, or leave existing decks as they are. Done in #83 (`packages/core/src/starters/upgrade.ts`): per starter note, one `fields_only` `NoteUpserted` clears the 1.0.0 or 1.1.0 credit, and the 1.0.0 gloss is replaced by the current one. Edited fields stay.
- Moved to "Needs the owner (hands-on)": Tatoeba and example sentences.
- [x] **No empty reveal step.** The study screen already drops reveal steps whose fields are all empty, so a Korean starter card (empty `example` and `notes`) now reveals in one step, and a Mandarin card shows the last step only when it has "Also read: …".
- [x] **To build (owner, 2026-11-27): the new event.** **Starter-upgrade race (#83).** An unsynced edit of a still-old-text field can lose to the upgrade. Fixing it in the UI would be a patch; it needs a new event. Recommend a `starter_upgraded` event, so replay can order the upgrade against local edits. Done in #142: an unsynced edit always wins over the starter upgrade, through the log-retained `StarterNoteUpgraded` event.
- [x] Seed factories stamp at `STARTER_SEED_EPOCH_MS`, so two devices that seed before syncing tie on HLC except for node id (#142). The upgrade can then be skipped for good on a field, and its pre-1.2 Notes/credit text stays. No user text is lost. Fix: treat a register written by an older release's starter seed as not an edit. Done in #152: a starter seed never hides the starter upgrade (the remaining cases are in "Left over from the overnight run 2026-11-28").

### Review and consolidate tags (deferred by the user)

Candidate for a later review. **No tags were changed.**

Tags in use today:

- **Starter decks:** `nikl-a`; part of speech from the NIKL list: `noun`, `dependent-noun`, `pronoun`, `numeral`, `determiner`, `verb`, `adjective`, `adverb`, `interjection` (`proper-noun` is mapped but no level-A note uses it); `hanzi-common` (Mandarin deck).
- **Automatic:** `leech` (added when a card lapses too often).
- **Imports:** CSV/TSV `Tags` and `Category N` columns become tags; Anki imports bring their own tags (for example `marked`, `leech`).

Proposed scheme:

- Namespaced tags: `level::` (e.g. `level::a` for `nikl-a`), `pos::` with the nine NIKL parts of speech folded into five (noun incl. dependent noun and pronoun, verb, adjective, adverb, other incl. numeral, determiner and interjection), `topic::` for subject groups, and `leech` kept as is.
- Use the single word "tag" everywhere in the UI instead of "category" (the importer's `Category N` columns included).
- Needs: a migration for existing starter notes (tag rename events, only for tags the starter seeded), a mapping for imported Anki `leech`/`marked`, and a decision on how hierarchical `::` tags show in Browse and the study-set filter.

## Study method and card order (Android test notes #5, 2026-11-24)

- [x] **Study screen `Method · Order` chip (session only).** Spaced repetition or Practice (cram over the current deck / filter, never changes FSRS); Deck order, Random (seeded), and Hardest first for Practice. Choices reset when the Study deck selection changes or the app restarts. Practice runs as the existing custom-study practice session, so its filter chip (×) and "Clear filter" end it too.
- [x] **Settings › Study Preferences:** "Default study method" and "Card order (all decks)" (synced LWW preferences `study_method` / `study_order`; the order is also written to every deck's `new_card_order`). An "Apply to all" button appears when some decks use their own order.
- [x] **To build (owner, 2026-11-27): copy the Settings card order into new decks.** **New decks start with source order.** A deck created or imported after choosing "Random (all decks)" gets `new_card_order: 'source'` (the deck default) until "Apply to all" or its own deck options change it. Done in #136: a new deck copies the Settings card order.
- [x] **Review order is collection-wide.** `study_order` orders reviews in every deck; only new-card order can differ per deck. Add a per-deck review order only if users ask for it. Kept (2026-11-27): built only if users ask.
- [x] **"Newest first" order** (suggested in the Android review) is not built; the three orders above cover the decided scope. Kept (2026-11-27): built only if users ask.

## Android test notes, 5 Dec 2026 (#250–#253)

The owner gave 15 Android test notes on 5 Dec and approved all, in their words: "Approve all except for 2-- let's do C for that one, but have a notification when users go to import/link that each tab will become its own deck." Sheets linked before this change are obsolete (owner: "we don't need to worry about them"), so nothing migrates them.

- [x] **Settings and Decks reorg (#250).** Settings order reset (About and Data licenses last, one Backups card); Linked sources and the folder panel moved from Decks to Settings; Create is a tab in Import / Export / Create; the device's own language is hidden unless it has decks. Squash-merged: a merge-commit conflict fix made rebase impossible.
- [x] **Words renamed Library (#250).** "My words" is "My cards"; the tag picker has its own full-width row.
- [x] **Bulk actions on duplicates (#250).** Per-note checkboxes, "Select extra copies", "Select none", "Archive selected" (confirm for two or more), "Tag selected". Archive only.
- [x] **Hide rating buttons (#251).** Per-device setting, off by default; a swipe hint replaces the buttons and "Show ratings" brings them back for that card.
- [x] **Tag search and set names (#251).** The tag picker filters by substring; "Save as set" suggests "deck · tags · preset"; saved sets show "Study ▶".
- [x] **Filter freeze fixed (#251).** An open Filter panel owns the screen; the card, rating bar and swipe guide are removed and study keys pause.
- [x] **Each Sheet tab and Excel sheet is its own deck (#252).** One linked source and one deck per tab; Excel imports make one deck per sheet; the "Each tab becomes its own deck" notice shows in the Drive link panel and in Bring my cards.
- [x] **Duplicates selection limited to shown groups (#253).** "Select extra copies" no longer reaches groups beyond the 50 on screen.
- [x] **Rating-bar focus and Filter keeps the card (#253).** Focus never lands in the hidden toolbar; opening Filter keeps a half-typed answer or drawn strokes.
- [x] **Bring my cards notices Google sign-in (#253).** It rechecks after "Connect Google" and on window focus.
- [x] **Link message counts every note (#253).** "22347 note(s) in 3 decks", not only the notes the link changed.

### Backlog from the 5 Dec batch

- [x] **agy's notes on older Sheet code (#289, 9 Dec 2026).** Columns on an archived linked Sheet report 0 changes (`sourceRunner.ts:675-677`); `SourcesPanel`'s catch blocks never call `setRegistry`, so a failed link can leave the in-memory sources registry stale; formula text is checked only under the "card id" header (`google-sheets-docs.ts:81-111`).
- [x] **Excel files linked from OneDrive, Dropbox, Drive or a local folder still read only the first sheet (#252).** Recommend one deck per sheet there too, in a follow-up. Owner, 8 Dec: approved (see "Decided 2026-12-08"). Done in #278 (9 Dec); the desktop app reads them too, one deck per sheet, in #284 (9 Dec).
- [x] (#289, 9 Dec 2026) **Linked Excel link preview throws "has no column names" when the first sheet is empty (9 Dec run),** although refresh picks the first sheet with headers (`CloudFilePickerPanel.tsx:254`, `GoogleDriveFileLinkPanel.tsx:59`). Make the preview pick the same sheet. `readXlsxGrid` in `cloudFileImport.ts:64` is dead in product code only: `packages/ui/tests/cloud-file-import.test.ts` still imports and tests it, so removing it means changing that test too.
- [x] **`SourcesPanel.tsx:303` passes `getState: () => state` (`packages/ui/src/components/`).** The same stale-state pattern #253 fixed in Bring my cards. Done in 2ed6b7c (9 Dec): Sources runs read the live collection.
- [x] **`useGoogleConnected` in `BringMyCardsPanel`: the window-focus recheck has no test (#253 reviewer).** The test already existed (#289, 9 Dec 2026).
- [x] **`SwipeGuideBanner.tsx:52-56` (`packages/ui/src/study/`) finds the rating bar through `parentElement.parentElement` (#253 reviewer).** Fragile if RatingBar ever wraps the hint. Done (9 Dec): the banner no longer walks `parentElement.parentElement`.

## Burn-down wave 2 follow-ups (2026-11-26)

Left over from #72–#75 and #79–#85, which burned down the 2026-11-25 code review. Each item is small and none blocks a release.

### Cloud transports and sign-in (#79, #74)

- [x] The 401 contract test doesn't prove that the token was force-refreshed. The fake ignores the Authorization header, and OneDrive's harness always returns the same token (`sync-transport-conformance.test.ts`). Done in #103: a token issuer rotates tokens in all three harnesses.
- [x] No per-call-site over-cap test for the image and audio processors, the picker downloads or the Docs export. Only the shared reader (`net/read-capped.ts`) is covered. Done in #103.
- [x] The 2 s interactive Retry-After ceiling is not tested in the OneDrive or Dropbox pickers. Done in #103.
- **Decided in "Owner decisions open" (2026-11-27).** A token-helper reply with no token now returns 502, so web Google shows "helper unavailable" with tap-to-renew instead of AUTH_REQUIRED. Check that this is the wording we want.
- [x] The 50 MB cap on Sheets `values.get` JSON is tighter than the same data as CSV. Done in #123: the read asks for compact JSON (`prettyPrint=false`) and the cap is the linked-file cap × 3 (150 MB), derived from `MAX_DRIVE_FILE_BYTES`.
- [ ] Behaviour changes to keep in mind: the 401 refresh no longer counts as an attempt for OneDrive and Dropbox (up to `maxAttempts + 1` requests), Google no longer retries 501, and the Dropbox picker's network-error text changed.
- [x] The native Dropbox and Microsoft auths keep their own `inFlightRefresh` (`dropbox-native-auth.ts`, `microsoft-native-auth.ts`). Move them onto `TokenRefresher`. Done in #97: both moved onto `TokenRefresher`.
- [x] The Google Drive, Dropbox and OneDrive transport `read()`s still load the whole file into memory. Skipped in #103: it needs an interface change in six transports and a streaming codec; see the design note in #103. Done in #159 for the web transports (Drive, Dropbox, OneDrive, local folder, BroadcastChannel); the native ones are listed in "Left over from the overnight run 2026-11-28".
- [ ] Run one real desktop sign-in per provider. The shared loopback helper (`platform-tauri/src/native/loopback-sign-in.ts`) has only mocks so far.
- [x] Picker deep link: require the `state` nonce once the hosted `picker.js` has been live a while. A callback with no `state` is still accepted (`native-picker-bridge.ts`). Done in #103: a callback with no `state` is refused.
- Moved to "Needs the owner (hands-on)": the Entra redirect URI.
- [x] `flash-cli audio --key-stdin` prints its prompt on stderr at a terminal. Check that it never echoes the key. Done in #103: raw mode at a terminal. Real terminals are unchecked (see "Needs the owner"); a lone Esc swallows the next key (see "Left over from the follow-ups batch 2").
- [x] `apps/desktop/.cargo/config.toml` (the `SQLITE_SECURE_DELETE` build flag) needs a comment that says why it sits in `apps/desktop/` and not in `src-tauri`. Done in #94: the comment says why it sits in `apps/desktop/`.

### Left from partly fixed review items (D11, S4, P3, §9)

- [x] D11 (review): the SQLite storages now append events and meta in one transaction. Done in #95.
- [x] D11 (review): two tabs of one browser profile could write at once and reuse `(device, seq)`. Done in #100: one writer per profile via Web Locks. A second tab shows "already open in another tab" with a "Use here instead" button, queued edits are saved before the handover, and a waiting tab takes over by itself when the writer closes.
- [x] S4 (review): UI components still read `note.fields[key]` directly. Route them through `noteField`. Done in #108.
- [x] P3 (review): a sync tick that changes `syncState` still re-renders every `useApp()` consumer. Move `syncState` out of the context value. Done in #104: `syncState` lives in its own store (`useSyncState()`).
- [x] §9 Native (review): event SQL runs only against `InMemorySqliteDriver`, never real SQLite. Run it against sql.js or a device. Done in #95: event SQL now also runs against sql.js and `node:sqlite`.

### Linked sources and refresh (#80, #72)

- [x] `markPermissionRequired` leaves an old `skipReason` in place. Done in #97: linked sources and refresh.
- [x] `applyCloudFileReconciliation` looks up the row outside `withSourcesLock`. It is harmless today, because it looks the row up again inside the lock. Done in #97: linked sources and refresh.
- [x] The new row-routing tests cover OneDrive and Dropbox only, not the Drive branch. Done in #97: linked sources and refresh.
- [x] Relinking without access leaves the row at `error`, not `permission_required`, until the next refresh. Done in #97: linked sources and refresh.
- [x] "Refresh all" still skips Google Sheets and Docs with no message while Google is disconnected. The Drive row message could apply to them too. Done in #97: linked sources and refresh.
- [x] A device that has synced linked decks but never opened Sources doesn't refresh them at launch. The launch check reads only the saved registry (`sources/hasLinkedSources.ts`). Done in #97: linked sources and refresh.
- [x] Local-folder `.xlsx` scans skip `canParseXlsx` (`sourceRunner.ts` ~1946). Done in #97: linked sources and refresh.
- [ ] The OneDrive and Dropbox pickers now pass `confirmArchive`, but they accept only `.csv`/`.tsv`/`.xlsx`, so a re-link there can never archive and the path has no test. Add a `confirmArchive` test once package links exist there. Done in #149 for the rest: the archive dialog names the package title (with a muted "From <file>" line), and a Drive picker re-link now asks instead of being held (#137).

### Import, CSV and zip (#72, #85)

- [x] Export, then re-import into the same collection, adds a copy of a note that lost the record-id race, because it is now exported under its note id (`flashpkg.ts` ~732, `import/record-ids.ts`). Needs a package-origin deck that already holds duplicate keys to test. Done in #102: `existingNoteMatcher` matches each note once, so no copy is added.
- [x] Zip detection decodes entry names as UTF-8, while extraction decodes a name without the UTF-8 flag as Latin-1 (CP437 names; `zip-entries.ts` ~85). Test with a real Anki or Drive archive. Done in #102: detection and extraction share `decodeZipEntryName`. Real archives are still unchecked (see "Needs the owner").
- [x] A space before an opening quote is still part of the cell (`csv.ts` ~96). Done in #102: `a, "b"` reads like `a,"b"`.
- [x] A cell that holds only spaces inside quotes still reads as empty, so it doesn't round-trip. Done in #102: it imports as those spaces and round-trips.
- [x] The Bring my cards preview still trims quoted padded cells, because its grid has no quote flags. The import keeps them. Done in #102: `parseDelimitedTable` carries the quote flags into the preview.
- [x] The Card ID write-back still doesn't quote outer spaces, unlike `exportCsv`. Changing it would start preserving spaces in cells that were unquoted before. Done in #102: a comment in `tabular.ts` says why it stays as it is; behaviour unchanged.
- [x] `scripts/packs/zip-entry.mjs` doesn't reject `:` in entry names. Done in #94: `:` in entry names is rejected.
- [x] The Dropbox transport and picker accept `.` segments, while OneDrive rejects them. Done in #97: `.` segments are rejected.
- [x] The NUL check in Tauri `readRelativeMedia` is tested only through its helper (`hasTraversalSegment`). Done in #102: a command-level test.

### Sync, replay and snapshots (#75, #82, #83)

- [x] TTS-key restore approximation when a snapshot has no registers (`events/snapshot.ts` ~58). Done in #96: documented, behaviour unchanged; bounds are in the `snapshot.ts` comment.
- [x] The Anki reader's idle timeout also runs during the read itself. Use `quiet()` there. Done in #96: the read uses `quiet()`.
- [x] The hydrate branch (`syncRunner.ts` ~441) still moves the snapshot counter after its queued write. Done in #96: branch counter fixed.
- [x] The counter moves even when the persist later skips the write, so the next snapshot can be up to 200 events late. Done in #96: the claim is given back when persist skips.
- [x] A sync that pulls 100 or more events snapshots regardless of the counter. Done in #96: kept on purpose as `SYNC_PULL_SNAPSHOT_EVENTS`.
- [x] Retained `unknownEvents` are shared objects between the serialized input and the live state. Done in #96: they are copied now.
- Moved to "Needs the owner (hands-on)", under "Design calls": the starter-upgrade race (#83), where an unsynced edit of a still-old-text field loses to the upgrade.
- [x] Starter upgrade (#83): the `SyncRuntime` hook wiring is not render-tested. Done in #105 (and #106 after #104 moved the sync state into a store).
- [x] Starter upgrade (#83): `legacySeed` builds the old decks with today's seeding code, so a seeding change can drift from what older builds wrote. Done in #105: the output is frozen in a golden snapshot (made from current code, hash-checked).
- [ ] Run the Drive `ifAbsent` race fix (C23) against real Google Drive: `createdTime` and `appProperties` in `files.list`, and how fast a create shows up in a name lookup.

### Packs, backups and memory (#82, #85)

- [x] A `full` backup with `withMedia` and no `loadMedia` loader silently writes a `daily` manifest. Done in #96: it now throws.
- [x] `.gz` packs between 50 and 150 MB are read whole before the codec refuses them. Done in #103: the picker refuses them at 50 MB.
- [x] The pack codec's uncompressed cap relies on fflate's `ondata` throw alone. Done in #103: the ISIZE trailer is checked first, and the codec keeps its own counter.
- [x] The DictionaryPanel presence index costs k × N. Done in #103: one pass, N plus each deck's own notes.
- [ ] The picker `maxBytes` caps are unverified on Capacitor (`readData: false` path).
- [x] `loadMaterializedCards` is kept, but nothing reads that table at boot. Removed in #89 with the cache (P5).
- [x] The `--full` pack build (`publish-packs.yml`) is not reached by any gate. Done in #103: `full-packs-build.test.mjs` runs it on a synthetic fixture.
- [x] `pnpm bench` is missing from AGENTS.md "Commands". Done in #94: added to AGENTS.md "Commands".

### Study screen and accessibility (#81)

- [x] `choice-sync-stable.spec.ts` may fail on some days, because the ranking is hashed by study day. If it flakes, pin the study day. Done in #105: the study day is pinned.
- [x] The "only other notes change" unit test for the choice key is weak. The e2e is the real proof. Done in #105: a render test, `choice-question-stable.test.tsx`.
- [x] The spoken count sentence exists only once the lazy announcer chunk has loaded. Done in #121: the count sentence renders eagerly (`study/dueCounts.ts`) and only the live region stays lazy; #130 made its render test wait on the element.
- [x] Tags are left out of the choice key on purpose, so a tag-only edit keeps the old options until the next card. Changed in #209: `choiceQuestionKey` includes the note's tags (as a sorted set), so a tag-only edit refreshes the open card's options.

### Tests and tooling (#73, #84, #85)

- [x] Burn down `REACT_COMPILER_BASELINE` (88 sites in 37 files; `purity` is off in `StudyScreen`). Partly done in #108; about 36 files are left (see "Left over from the follow-ups batch 2").
- Moved to "Needs the owner (hands-on)": the required Security checks.
- [x] CodeQL covers JavaScript, TypeScript and Actions only. Add Rust, Kotlin and Swift to `desktop.yml` and `native.yml` if wanted. Done in #155: Rust (`build-mode: none`) joined the CodeQL matrix in `security.yml`.
- [ ] Add Kotlin and Swift CodeQL to `native.yml` if wanted.
- [ ] Watch the first Gradle Dependabot PRs on the Capacitor project: `cap sync` rewrites `capacitor.build.gradle` and `capacitor.settings.gradle`.
- [x] The string-value `__proto__` test and the `({}).polluted` check can't fail. Done in #94: the check can fail now.
- [x] `phase5-audio.spec.ts` ~351: polling `getVoices` can pass before the key press reaches `speak`. Done in #105.
- [x] The front auto-speak absence check waits only two frames. Done in #105.
- [x] The `flash-cli mcp` child-process test has no explicit timeout or kill. Done in #94: explicit timeout and kill.
- [x] The retry reporter doesn't escape `%` in `::warning` messages, and has no automated test. Done in #94: `%` is escaped; the S4624 nested template literal followed in this batch.
- [x] The 26 MiB snapshot fixture is heavy: moved to "Left over from wave 3" (#90) below.
- [x] `sw-picker.spec.ts` matches the exact regex text of the denylist. Done in #105.
- [x] The `listFolderDecks` coverage (hide archived, name and id order) was dropped with the function. Dropped in #105: the function is gone, so there is nothing to test.
- [x] UI render tests still to write once `happy-dom` is in: `rateCard`, `undoLastReview`, `redoLastUndo`, `emitEvents` with a failed persist, the P3 render-count test, and the effect wiring in `ReminderRuntime`, `MediaImage` and Browse (see the decision below). Done in #90: 16 render tests.
- [x] A coverage threshold in `vitest.config.ts`, once `@vitest/coverage-v8` is in. Done in #90: 63/54/54/64, checked by `pnpm coverage` in CI.

### Left over from the dead-code pass (#85)

- [x] knip still lists 60 unused value exports and 121 unused type exports, mostly component prop types and module constants. Un-export them in a later pass. A few are `default` exports used through `lazy()`. Done in #108.
- [ ] R8 leftovers: the per-review FSRS loop (`stats.ts`, `replay.ts`), the `.flashpkg` layout and note-type payloads, and the device-speech wrappers.
- [ ] Moving the shared SQLite code out of `@flash/platform-capacitor` needs a new workspace package. `platform-tauri` also takes `isPickerCallback`, `SystemBrowserLauncher` and `ICloudDocumentPlugin` from it.
- Moved to "Needs the owner (hands-on)": owner chores.

### Korean 2 consolidation audit, app bugs (#93)

The audit (`docs/Audit.md`, untracked in the main checkout) was about the plan for merging the Korean sheets; four of its findings were app bugs.

- [x] **C8:** the Sentence, Cloze and Grammar presets now speak and render their target-language fields in the deck's language (`noteTypeForDeck`), and a linked sentence sheet's deck language comes from the script of its Sentence column.
- [x] **C9:** a `.flashpkg` deck file with two records sharing an `id` keeps the first and warns; records whose field keys match none of the note type's import blank and warn. Library and OneDrive/Dropbox `.flashpkg` imports now show package warnings.
- [x] **C1:** a CSV/TSV quote that never closes, or has text after its closing quote, is read as plain text, so the rows after it are kept.
- [x] **To build (owner, 2026-11-27): offer once to set the language.** **C8 reaches only new links.** A Sentence deck already linked from a sheet keeps the language `en` it was given, so it still speaks English, and no screen changes a deck's language. The offer covers each Sentence, Cloze or Grammar deck whose text is in another script. Done in #144: a one-time Library row per Sentence, Cloze or Grammar deck offers to set its language.
- [x] C8 minors (#93 review): the `.apkg` export takes the `{{tts}}` language of a shared built-in note type from the first deck it exports, and has no test for it. A user's own `lang` on a built-in Sentence, Cloze or Grammar field is overridden by the deck's language. The import status-line warnings have no UI test. Done in #124: an `.apkg` export with decks of several languages sharing a built-in note type writes one Anki note type per language (`Sentence (ko)`), a field `lang` that differs from the preset is kept, and the import status-line warnings have a render test.
- [x] **To build (owner, 2026-11-27): the archive-count preview.** **C9, third point:** re-importing with archive-on-upgrade archives every note whose `id` changed, with its review progress. Recommend a preview that counts the notes it would archive. Done in #137: a re-import with archive-on-upgrade shows how many notes it would archive, with Continue and Cancel; background refreshes hold the update.
- [x] Two CPU-heavy unit tests timed out under load and failed `pnpm gate` on main too: `backup-runner` "keeps pre-restore snapshots outside the rolling 14…" (~3.5 s alone, against the 5 s default) and `onedrive-transport` "retries a failed fragment…". Each now has a 30 s timeout.

### Left over from wave 3 (#87–#90)

- [x] #88 S6: the Export for Anki CSV leaves the GUID, note type, deck and tags columns unguarded. Try Anki's `#deck:` and `#notetype:` file headers for the deck and note type (check that Anki creates a missing deck), then record the remaining tag and GUID risk. Done in #102: the note type is a `#notetype:` header; the deck stays a column (see "Decisions needed (batch 2026-11-26b)"). The tag and GUID risk remains.
- [x] #88: the Anki path could entity-encode every leading `-` and drop the Hangul heuristic there. Done in #102: every leading `-` is an entity on the Anki path.
- [ ] #88: import an exported CSV into real Anki once, to check that `&#61;` and the like show as `=` and don't affect Anki's duplicate check or sort field.
- [x] #88: a UI now offers the "for other apps" CSV (`stripRichText: true`): the **For other apps** box in the Browse bar and the tag export (#93). Unticked, the CSV is the round-trip one, unguarded by design.
- [x] #88: fullwidth lookalikes (＝, ＋) are not guarded. Done in #102: guarded in both exports. Whether a spreadsheet runs them is unverified.
- [x] #89: `tests/e2e/sync.spec.ts` now compares event ids only, not each device's derived schedules. Add a state-level check (replay the stored logs, or read in-app state through a test hook). Done in #105: it also replays each device's stored events.
- [x] #90: shrink or lazily build the 26 MiB D12 snapshot fixture in `sync-engine.test.ts`, then the coverage-only 15 s `testTimeout` could go back toward 5 s. Mostly done in #105: built lazily once, 25 MiB + 1 byte, `testTimeout` 8 s. The floor is the codec cap.
- [x] #90: put a floor (≥ 50) on each threshold in `tools/hooks/settings.test.mjs`. Done in #94.
- [x] #90: fake `Date` as well as timers in the web badge test (`packages/ui/tests/effect-wiring.test.tsx` ~39). Wait for a ready signal rather than `flush(5)` in the P3 render test. `apps/*` shell code sits in the coverage denominator. Done in #122: both reminder timer tests pin a fake clock. The P3 render test already waited on `whenSyncReady` since #104. `apps/*` stays in the coverage count on purpose: every shell file has tests.
- [x] #90: `pnpm gate` runs plain `pnpm test`, so parallel branches can each pass and together drop under the coverage thresholds (like the bundle budget). Run `pnpm coverage` after merging main. Decided 2026-11-28: keep plain `pnpm test` in the gate; the orchestrator runs `pnpm coverage` on main at the end of each batch. Owner in chat: "I approve all your recommendations". Changed 2026-11-28 by the system review (#4; owner in chat: "I approve 2-5"): `pnpm verify`, which `.githooks/pre-push` and CI both run, runs `pnpm coverage`. Branches that pass alone can still drop under the thresholds together, so the end-of-batch run on main stays.

### Left over from the follow-ups batch (#94–#97)

- [x] `tools/gemini/rails.mjs`: a review with one tagged `[note]` line plus an untagged mid-line "Blocker: …" still reads as notes-only. Could also retry when an untagged line matches `blocker` (#94 review). Done in #105: an untagged line naming a blocker now retries. The plural "Blockers: X" still reads as merge (see "Left over from the follow-ups batch 2").
- [ ] Capacitor `executeSet(set, true)` rollback is unverified on a real Android or iOS device (#95).
- [ ] The Tauri `sql_execute_batch` command is unverified inside a running desktop app. Only the Rust function and the TypeScript side over `node:sqlite` are tested (#95).
- [ ] The native Dropbox and Microsoft auths on `TokenRefresher` are unverified on a device (#97).
- [ ] The launch refresh for synced linked decks is unverified in a two-device `?device=a` / `?device=b` session (#97).
- [ ] The Anki read with no idle limit is unverified on a large `.apkg` on a slow phone (#96).

## Decisions needed (burn-down, 2026-11-26)

The owner accepted every recommendation on 2026-11-26.

- [x] **Add `happy-dom` as a dev dependency for UI render tests.** Recommend yes. It unblocks the §9 `rateCard`, undo, redo and failed-persist tests, the P3 render-count test, and the effect wiring of #82 and #83. Done (#90).
- [x] **Add `@vitest/coverage-v8` and set a coverage threshold.** Recommend yes. Done (#90).
- [x] **Starter-deck upgrade defaults (#83).** The deck description is replaced unless the user wrote or cleared one. Notes is cleared when it equals either the 1.0.0 or the 1.1.0 credit. The upgrade runs silently, with no notice and no undo entry. Archived starter notes are upgraded too. Recommend keep all four. Decided 2026-11-26: keep.
- [x] **Starter upgrade does not rewrite `source.package_version` (#83).** The release lives in the `StarterDeckUpgraded` event, and no screen shows a native deck's version. Recommend keep. Decided 2026-11-26: keep.
- [x] **Accepted limitation (#83).** A device on an older build ignores `fields_only` and can bake the upgrade's `deck_id` into its snapshots. A concurrent move can then stay lost there, and on devices that bootstrap from that snapshot. Recommend accept. Decided 2026-11-26: accept.
- Moved to "Needs the owner (hands-on)": the licence key.
- [x] **CSV tag backslash escaping (#72).** `exportCsv` writes the tag `a,b` as `a\,b`, so Flashcards Deluxe or Excel show the backslash. Recommend accept; the other way breaks the tested `daily; topik-1` import. Decided 2026-11-26: keep.
- [x] **Licence keys bought outside the stores stay off for store builds (#74).** Decided: in-app purchase only. Keep `VITE_STORE_LICENSE_KEYS` off and keep this recorded, because App Store guideline 3.1.1 restricts key unlocks. Already decided: keep.
- [x] **Screen-reader live region wording (#81).** It names the event only ("Next card.", "Answer shown."), not the card's text. Recommend keep, and add the front text only if screen-reader users ask. Decided 2026-11-26: keep.
- [x] **Reminder badge lag and media retry (#82).** The web badge lags up to 2 s after a rating (`BADGE_CHANGE_DEBOUNCE_MS`), and a missing image is retried at most every 5 s (`MISSING_MEDIA_RETRY_MS`). Recommend keep both. Decided 2026-11-26: keep.
- [x] **A full backup that finds no media keeps the `daily` manifest (#82).** Pinned by a test. Recommend keep. Decided 2026-11-26: keep.
- [x] **P5 (review): the materialized card cache is write-only.** Every persist writes it and nothing reads it. Recommend measuring boot at 50k reviews first: if replay is fast enough, stop writing the cache; if not, read it at boot. Done (#89): boot at 50k reviews stays fast without the cache (`docs/perf-boot-50k.md`).
- [x] **D19 (review): a moved note's reviews replay under the new deck's FSRS params.** Recommend accept and document it. A card follows the settings of the deck it is in, as in Anki. Accepted and documented in `docs/design_blueprint.md` (§4.1).
- [x] **S6 (review): CSV export allows formula injection.** Recommend prefixing `'` to cells that start with `=`, `+`, `-` or `@` only in the "for other apps" export, and skipping `-` followed by a Hangul letter, so grammar entries like `-(으)ㄴ` stay as they are. Partly done (#88); see "Left over from wave 3".

### Left from the single-writer tab (#100)

- [x] No unit test covers the shell wiring in `apps/web/src/main.tsx` (`exposeWhenSaved` → `whenSaved`). The UI tests cover `AppProvider` and `FlashcardsApp`, and the e2e waits for each rating to land before "Use here instead", so deleting the shell link passes. Add an e2e that slows one write before the click. Done in #107: `single-writer-save-first.spec.ts`.
- [x] A take-over request that arrives after the lock is held but before the app mounts finds no persist queue. Boot-time writes such as `setDeviceMeta`, sample seeding and migrations then fail on blocked storage and `boot()` rejects unhandled before the reload. The write barrier keeps started transactions whole and the next boot re-runs them, so nothing is lost. Wait for boot to finish before honouring a request. Done in #107: the handoff waits for `booted`.
- [x] `packages/ui/tests/writer-handoff-wiring.test.tsx` imports `apps/web/src/writer-handoff.ts`, so a library test depends on the app. Replace it with a local stand-in that records `release` and awaits `whenSaved`. Done in #107: a local stand-in.
- [x] `blockWrites` replaces `storage.close` with a rejecting stub. If the lock is stolen while `yieldWriter` is still running, `stop()` calls that stub, which raises an unhandled rejection just before the reload and doesn't close the database (agy, #100). Done in #107: `close` stays real.
- [x] `pause` in `writer-handoff.ts` doesn't check `signal.aborted` before waiting. A tap on "Use here instead" after this tab has already won the lock, but before the app has rendered over the waiting screen, waits a full 3 s round and keeps sending take-over requests (agy, #100). Done in #107.
- Moved to "Needs the owner (hands-on)", under "Real devices and services": Safari, Firefox, Capacitor and Tauri, a stolen lock in a real browser, and an old tab whose lazy chunk 404s after a deploy.
- [x] Bundle: #100 takes initial study-screen JS to 159.95 of 160 KB. The next change that adds to the initial bundle needs a trim first. Done in #104: 156.69 KB of 160 KB after it, 156.73 KB after #107 (a re-measure from a fresh worktree is still wise).

## Decisions needed (wave 3, 2026-11-26)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- Moved to "Cross-platform gaps", under "Desktop": Tauri store builds accept licence keys whenever a public key is set (#87).
- **Decided in "Owner decisions open" (2026-11-27).** **Rotating the licence key locks out every key already issued (#87).** Recommend never rotating unless the private key leaks. If it does, ship the old public key alongside the new one for a transition.
- Moved to "Needs the owner (hands-on)", under "Unverified from batch 2026-11-26b": **An unguarded grammar entry like `-(으)ㄴ` may still show as `#NAME?` in Excel (#88, not verified).** It is in the "for other apps" CSV. Recommend checking once in Excel; if so, guard every leading `-` in that export too (the `'` prefix is invisible in Excel).

## Left over from batch 2026-11-27 (#136–#144)

- [x] Library (#144): no tests for the read-only guard on the language offer or for the Undo banner's Close. `LANGUAGE_NAMES` shows raw tags (`en-US`, or empty) in the offer copy. Done in #154.
- [x] Core (#136): `newDeckCardOrder` (`packages/core/src/decks/new-deck-order.ts`) repeats the `studyOrderToNewCardOrder` mapping (`packages/core/src/study/card-order.ts`); it should call it. Done in #146.

## Decisions needed (follow-ups batch, 2026-11-26)

The owner accepted every recommendation on 2026-11-26.

- [x] **Two tabs of one browser profile can still write at once and reuse `(device, seq)` (#95 left this open).** Renumbering seq in storage is not enough, because each tab keeps only its own events in memory. Fix: one writer per profile via Web Locks. Owner choice: what the second tab shows. Recommend an "already open in another tab" screen with a "Use here instead" button. Decided 2026-11-26: build it (**To build**, see D11).
- [x] **While Google is disconnected, linked Google Sheets and Docs rows now show "Connect Google to refresh this file." (permission needed)** instead of keeping their last state silently (#97). With the new launch refresh, a device that synced Sheets decks but never connected Google shows this after its first launch. Recommend keep. Decided 2026-11-26: keep.
- [x] **agy's linked-issue filter trusts only the owner and write, maintain or admin collaborators; triage is untrusted (#94).** Recommend keep. Decided 2026-11-26: keep.
- [x] **An agy review with no tagged line now retries rather than holds (#94).** Recommend keep. Decided 2026-11-26: keep.

## Left over from the follow-ups batch 2 (#102–#108)

Open items, grouped by PR. Dependabot and CI come last.

### #102

- [x] The `#notetype:` omission and `headerValue` line-break handling have no tests. Done in #114.
- [x] `csv.ts:174`: a first-row quoted all-space row is kept when `hasHeaderRow: false`. Done in #114.
- [x] `safe-unzip.ts:220`: a flagged UTF-8 name that collides with a CP437 name fails closed, and that path has no test. Done in #114.
- [x] `record-ids.ts:64`: `sameContent` (+2) outranks the replay pick (+1) during an upgrade. Done in #114: kept `sameContent` above the replay pick; instead an upgrade no longer archives a note whose source key the package still lists.

### #103

- [x] A lone Esc in `--key-stdin` swallows the next key (Enter, Ctrl-C). Done in #111.
- [x] 3 SonarCloud minors. Done in #111 (2 S7758 and 1 S3776).
- [x] Item 4, streamed transport `read()`, was skipped; see the design note in #103. Done in #115 as the cheap step: Drive, Dropbox and OneDrive `read()` are capped per file kind. The full streaming interface stays open, see "Left over from the follow-ups batch 2026-11-27".

### #104

- [x] The anki-ruby fast-check alphabet lacks `}`, `\n` and astral Han. Done in #114 (no bug found).
- [x] The `toggleDeckLayout` test in `library-actions.test.tsx:83` can pass without checking anything. Done in #112.
- [x] `LaunchSyncEffects` now runs before AppProvider's effects. No known dependency on the old order. Done in #113: no dependency on the old order; documented in a comment.

### #105 (#106 fixed its clash with #104)

- [x] The plural untagged "Blockers: X" still reads as merge (`rails.mjs:122`). Done in #111.
- [x] The no-starter-deck test can't catch a `hasStarterDeck` that wrongly returns true. Done in #112.
- [x] D12 fixture floor: 25 MiB + 1 byte, because the cap is a codec constant. `testTimeout` is 8 s. Done in #112: the fixture is now 64 KiB via injected `snapshotLimits`; the 8 s coverage `testTimeout` stays for the slow rolling-backup tests.
- [x] `listFolderDecks` coverage was skipped, because the function is gone. Closed: the function is gone.

### #107

- [x] If the first render throws inside React, `booted` never resolves: `boot()` resolves before AppProvider's effect runs. The asking tab then gets the lock only by stealing it after 120 s. Done in #113.
- [x] The `boot().catch(() => { markBooted(); throw err })` path has no test. Done in #113.
- [x] Sonar S7785 (prefer top-level await) on `main.tsx` was left as a promise chain, plus 3 new Sonar minors. Done in #113: S7785 stays a promise chain with NOSONAR, because top-level await would deadlock the lazy other-tab chunk.

### #108

- [x] `REACT_COMPILER_BASELINE` (`eslint.config.js`) is down to three files: StudyScreen `purity`, BrowseScreen `incompatible-library`, AppContext `refs`. Done in #184. Down to two in #205 (StudyScreen cleared).
- [x] Hardening: `noteEditDiff.ts:32` and `ColumnMapping.tsx:287,291` still use raw `x.fields[key]` lookups on edit snapshots and import-preview rows (not Notes), with the same prototype-key exposure. Done in #112.
- [x] `packages/core/src/tags/duplicates.ts:105` reads `note.fields[field]` raw. `findDuplicateGroups` throws a TypeError when a note type's key field is `constructor` and the note lacks it. Route it through `noteField`, with a test. Done in #112.
- [x] The Draw prototype-key test has no assertion of its own; it relies on a crash or a React log. Done in #112.
- [x] `populatedRevealStepsFor` in StudyScreen is exported only for the test, so knip may flag it. Done in #112.

### Dependabot and CI

- [x] Dependabot #66, #67 and #76 merged. #68 closed: @types/node 26, and Dependabot ignores that major because the runtime is Node 24.
- [x] #77 (sqlx 0.9) waited for tauri-plugin-sql on sqlx 0.9. Done 16 Dec: plugin 2.7.0 came in with #338, which broke the desktop build until our own sqlx moved to 0.9 too.
- [x] #78 (Gradle 9.9) waited for an AGP that supports Gradle 9.6+. AGP 9.4 does; done in #236 (Gradle 9.9.3).
- [x] `apps/desktop/src-tauri` no longer pulls the vulnerable `rsa` 0.9.10: sqlx 0.9 dropped it from the lockfile (16 Dec).
- [x] **A pull request could merge with a failing desktop build.** #338 auto-merged red and left `main` unable to compile the desktop app. Owner, 16 Dec: `verify` now requires the `desktop.yml` builds when a desktop path changes, as #336 does for Android and iOS.
- [ ] When the Capacitor bump from the closed group #239 comes back, run `cap sync` on it and commit the generated `android/` and `ios/` files.
- [x] CI: watch the next `publish-packs` run on main. wrangler-action 4 (#66) and actions/cache 6 (#67) haven't run there yet. It ran green on main on 2026-11-27.
- [x] Dependabot 2026-11-27: #126 (codeql-action pins) and #127 (mdast-util-directive) merged; #125 (Gradle 9.9) closed, like #78, until AGP supports Gradle 9.6+; #128 (@types/node 25) closed with "ignore this major version", because the runtime is Node 24.
- [x] **To build (owner, 2026-11-27): make `dependency-review` tolerate a skip, then the Security jobs become required.** Making the Security jobs (`security.yml`) required checks needs a `dependency-review` that tolerates a skip, because it runs only on pull requests. Done in #139: the job runs on every event and reports success outside pull requests; the ruleset change is the owner's next step.

### Open on purpose

- [ ] R8 FSRS-loop refactors and the shared SQLite package split: big refactors with no user-visible gain. They stay listed (see "Left over from the dead-code pass (#85)").

## Left over from the follow-ups batch 2026-11-27 (#111–#115)

Open items, grouped by area.

### Merge-gate tooling

- [x] `tools/gemini/rails.mjs:126`: the `ANY_BLOCKER` regex has 2 SonarCloud MAJOR issues (S8786 backtracking, S5843 complexity 39). Strip `*` first, or split the regex. Split into three linear patterns in #119.
- [x] A plural answer starting with "none" ("Blockers: none, except X") still reads clean. Fixed in #119 (allow-list after none / n/a).
- [x] "Blockers: 0", "Blockers: nothing" and "Blockers: no blockers found" falsely retry. The owner cleared them on 2026-11-27; cleared in #134.
- [x] A bare plural heading `**Blockers:**` over an untagged list still reads clean (found in #134's review; older than #134). The singular `**Blocker:**` retries. Making the plural retry too only tightens the gate. Done in #139.
- [x] A negation with a colon hides what follows it: `Blockers: no blockers: a.ts:1 wrong` reads clean because `NEGATED_BLOCKER` matches first (found in #134's review; older than #134). Tightening only. Done in #139: only the negated label is skipped.

### Sync

- [x] Transport read caps (`packages/platform-web/src/sync/sync-read-caps.ts`) are tied to the default `SYNC_CODEC_LIMITS` and `SYNC_MEDIA_LIMITS`. The engine's `maxMediaBlobBytes` and `snapshotLimits` overrides could drift past them. Link them or comment. Linked in #117.
- [x] `head.json` `segments` grows about 60 bytes per push and is never pruned. Since #115 a head over 25 MiB (about 440k pushes) fails sync. Prune or compact. Compacted in #120.
- [x] 20k-card collections already exceed the snapshot codec limit (69.7 MiB raw, 5.07 MiB gzipped, measured), so they never get a snapshot. Fixed in #120 (128 MiB unpacked cap on desktop and web, 25 MiB on Capacitor).
- [x] Local-folder, iCloud/Capacitor and Tauri `read()` are still uncapped. Capped in #117. The full streamed `read()` interface (#103 design note) is still open.

### Core import/export

- [x] The S4 sweep is half done: `note.fields[key]` is still read raw in `packages/core/src/import/csv-export.ts:124`, `export/anki/apkg.ts:502,542`, `sources/tabular.ts:517,610` and `sources/content-hash.ts:18`. A note type with a `constructor` field that a note lacks puts `Object`'s function into the export text, sort key or hash, or makes `hasRuby` throw. Route them through `noteField`, with tests. Done in #118.

### CLI

- [x] `--key-stdin`: an escape sequence split across two reads right after Esc leaks its tail into the key, and Esc, `O`, Enter in one read loses the Enter. Unlikely on real terminals. Fixed in #119.

### Tests

- [x] Flaky `packages/ui/tests/note-field-prototype-keys-screens.test.tsx` "the Library stroke pre-cache counts no characters from them" (`flush(20)` timing; failed once in CI). Waits on a condition since #119.
- [x] Local `pnpm gate` also times out under load in `app-context-review.test.tsx`, `starter-packs-check.test.mjs`, `shard-packs`, `writer-tabs`, `leech-backfill`, `lazy-services-retry` and `launch-source-check`. Fixed by reading the causes in #119 (not reproduced).

## Decisions needed (batch 2026-11-26b)

Kept as shipped on 2026-11-27, when the owner approved clearing the decision queue: every default below stands. Reopen one by asking.

- [x] **Anki CSV: the deck stays a column, and the note type moved to a `#notetype:` header (#102).** A `#deck:` header would drop the deck for most users, who import into a fresh Anki. Recommend keep.
- [x] **Zip names without the UTF-8 flag (#102):** read as UTF-8 when well-formed, else as CP437. Recommend keep.
- [x] **Local pack files are capped at 50 MB, was 150 MB (#103).** The codec already refused more. Recommend keep; raise it only if a real pack needs more.
- [x] **A stale cached `picker.js` callback without `state` is ignored (#103).** The user picks again. Recommend keep.
- [x] **A Dexie ES2018 build alias (#104).** Technical. Recommend keep.
- [x] **The launch source check fetches one small chunk about 50 ms after first paint (#104).** Recommend keep.
- [x] **New UI APIs `useSyncState`, `useLibraryActions` and `getState` (#104).** Technical; for information only.
- [x] **Single-writer `booted` has no timeout of its own (#107).** A hung boot is taken over after the asking tab's 120 s limit. Recommend keep.
- [x] **When boot fails, the error is still rethrown after `markBooted()` (#107).** Recommend keep.
- [x] **The knip un-exports in #108 also reach about 25 files outside `packages/ui`** (core, platform-web, platform-capacitor, platform-tauri), each only dropping an `export`. For information only.
- [x] **#107 and #108 are technical, with no product defaults beyond those listed.** For information only.

## Decisions needed (batch 2026-11-27)

The owner decided every item below on 2026-11-27.

- [x] **Pack upgrade with "archive removed notes" (#114):** a package note that lost its source key to a moved-in duplicate now stays live with its old content (it was archived). The deck shows both notes. Recommend keep: it writes nothing and loses nothing. Decided 2026-11-27: keep.
- [x] **CSV with no header row (#114):** an all-blank row 1 (quoted spaces too) is now dropped silently like later blank rows; before, an unquoted one gave an "empty row skipped" warning. Recommend keep. Decided 2026-11-27: keep.
- [x] **agy merge gate, singular forms (#111):** "Blocker: none found" and "**Blocker:** none" still read as a blocker (retry), while the plural forms now merge. Clearing them loosens the check, so it's the owner's call. Recommend clear them, the same way as the plural forms. Decided 2026-11-27: clear; cleared in #134.
- [x] **Sync read caps (#115):** head and manifest 25 MiB, segment 20 MiB, snapshot 30 MiB, media 20 MiB. An over-cap file is handled the way an over-limit file already was (skipped, or for head and manifest, the sync fails). Technical; for information only. Decided 2026-11-27: noted.
- [x] **#112 and #113 are technical, with no product defaults.** For information only. Decided 2026-11-27: noted.

## Left over from the follow-ups batch 2026-11-27b (#117–#120)

Open items, grouped by area. The batch ran one round; its fallout is here instead of a second round.

### Sync transports (#117)

- [x] The full streamed `read()` interface (#103 design note) is still open; #115 and #117 only cap `read()` per file kind. Done in #159 for the web transports; the native remainder is in "Left over from the overnight run 2026-11-28".
- [x] The native adapter cap wiring is untested: `createICloudDocumentPlugin` forwarding `maxBytes`, and `createFsBridge` returning TOO_LARGE with the size. Done in #141.
- [x] iCloud downloads an oversized placeholder before the `max_bytes` check (`icloud.rs` `placeholder_size`, and the Swift side). Check the placeholder size first. Done in #141.
- [x] `assertSyncReadCapsCover` rejects any override above the defaults, stricter than its description ("transports would refuse"). Done in #141 (description fixed to match the code).

### Sync engine (#120)

- [x] The mobile-browser PWA gets the 128 MiB snapshot cap; only Capacitor keeps 25 MiB. Decided: mobile browsers keep 25 MiB like Capacitor (an out-of-memory tab is killed before error handling runs); done in #140.
- [x] **Scale the snapshot threshold with the snapshot size** (old snapshots are not pruned: decided in "Owner decisions open", 2026-11-27). Big collections upload a ~5 MiB snapshot every 500 events. Done in #140.
- [x] `packages/core/src/sync/engine.ts:99`: the `snapshotLimits` comment is stale. Done in #140.
- [x] `planHeadCompaction` re-folds full segments after a partial one (efficiency). Done in #140.
- [x] A legacy head with N ranges folds them all in one push. Done in #140 (tested with 1,200 ranges).

### Merge-gate tooling and tests (#119)

- [x] `packages/ui/tests/app-context-review.test.tsx:79`: the wait passes the first time one persist is seen, so a later duplicate persist goes unnoticed. Flush once more after it and assert the count again. Done in #139.

## Decisions needed (batch 2026-11-27b)

The owner decided every item below on 2026-11-27.

- [x] **agy merge gate, plural clean forms (#119):** "Blockers: 0", "Blockers: nothing" and "Blockers: no blockers found" still retry. Clearing them loosens the check. Recommend clear them, with the same allow-list (only `found`, `identified` or `in this diff` may follow), because they are plain "no blockers" answers that cost needless retries. Decided 2026-11-27: clear; cleared in #134.
- [x] **Snapshot cap (#120):** 128 MiB unpacked on desktop and web; phones (Capacitor) keep 25 MiB. Recommend keep, and measure a 20k-card snapshot on a real phone before raising the phone cap. Decided 2026-11-27: keep.
- [x] **Unlisted sync segment files are never deleted (#120):** cleaning them up deletes remote data. Recommend leave them until a real collection shows the space matters. Decided 2026-11-27: leave them.
- [x] **Technical, for information (#119):** after none / n/a only `found`, `identified` or `in this diff` may follow, so "none (see notes)" retries; and a lone Esc followed by a read that is exactly a sequence tail drops that tail. Decided 2026-11-27: noted.
- [x] **Head compaction threshold 1000 segments (#120).** Technical; for information only. Decided 2026-11-27: noted.

## Decisions needed (batch 2026-11-27c)

The owner decided every item below on 2026-11-27.

- [x] **Sheets JSON memory ceiling (#123):** a Google Sheet read may now hold up to 150 MB of JSON (was 50 MB), so a sheet that loads as a linked CSV also loads here. Recommend keep; a factor of 2 (100 MB) would still cover every measured deck except mostly empty grids. Decided 2026-11-27: keep 150 MB.
- [x] **A field's own language wins over the deck's (#124):** nothing records who set a field's `lang`, so a value that differs from the preset's default counts as set by the user. A user who deliberately picks the default value is not told apart. No screen edits a built-in's field languages today. Recommend keep. Decided 2026-11-27: keep.
- [x] **Per-language Anki note types (#124)** are named like `Sentence (ko)`. Recommend keep. Decided 2026-11-27: keep.
- [x] **Anki note-type ids (#124):** a language exported alone keeps the plain note-type id, so re-exports keep updating the same Anki note type; a mixed-language export uses per-language ids. Moving a deck between the two kinds of export lands its notes in a different Anki note type, which Anki won't merge. Recommend keep. Decided 2026-11-27: keep.

## Left over from the follow-ups batch 2026-11-27c (#121–#130)

Open items, grouped by area.

### Unverified

- [ ] A real screen reader (NVDA, VoiceOver) on the eager count sentence (#121).
- [ ] A live Google Sheet: whether `values.get` honours `prettyPrint=false`, and whether non-ASCII comes back raw or `\u`-escaped (#123).
- [ ] A real two-language `.apkg` imported into Anki or AnkiDroid (#124).
- [ ] The midnight-crossing badge flake was never reproduced (#122).
- [ ] No panel from #129 was checked by hand in a browser.

### Known limits

- [x] MediaImage keeps one object URL alive after `src` changes to a non-media value, until the next read or unmount (#129). Done in #153.
- [x] The SourcesPanel platform-change test swaps the platform inside one `AppProvider`, which the app never does, so it pins only the reset logic (#129). Done in #149: the test now mounts five boots, as the app does.

### Tests

- [ ] Under heavy local load (several agents at once), `phase4` Markdown pages failed once in the #129 run. Done in #148 for the rest: the `sync-read-caps` (100k segments) and `writer-tabs` (yielding) unit tests no longer sit near their timeout, and `rebuild-reload-prompt` no longer races a second app page. #148 could not reproduce the `phase4` failure and changed nothing there, so that e2e stays open until it is seen again (#129 run).

## Left over from the follow-ups batch 2026-11-27c (#139–#141)

Open items, grouped by area. The batch ran one round.

### Merge-gate tooling (#139)

- [x] A heading with the colon outside the bold, `**Blockers**:` or `**Blocker**:`, over an untagged list still reads clean in `tools/gemini/rails.mjs`: after the `*` are stripped, the answer is empty. It is older than #139, and singular and plural behave the same. Making it retry only tightens the gate. Done in #151.
- [x] `tools/gemini/rails.mjs:135`: the `(?:^|[^a-z])` boundary in `NEGATION_WORD` (so `Cannot blocker: a.ts:1 wrong` is not read as negated) has no test in `rails.test.mjs` (agy note on #139). Done in #151.

### Sync (#140, #141)

- [ ] On-device check of the iCloud pre-download size check (`sizeBeforeDownload` in `ICloudDocumentsPlugin.swift`, `size_before_download` in `icloud.rs`) with dataless and `.icloud` placeholder files. CI compiles both, but neither has run on a device (#141).

## Left over from the overnight run 2026-11-28 (#146–#162)

- [x] #146: a snapshot written before #146 still hydrates with the old rule, so a lower-HLC concurrent `DeckSettingsChanged` can lose after hydration from such a snapshot (candidate for a snapshot format upgrade). Done in #191: snapshot format 3; an older snapshot is replayed from the log once.
- [x] #149: `SourcesPanel.tsx:201-208` render-time platform reset is dead in the app and now untested: delete it or test it. Done in #184: deleted.
- [x] #149: `cloudFileSource.ts:519` Cancel returns before `columnMapUnsaved` (matters only if table formats reach the archive preview). Done in #184: Cancel now takes the failure path; untested, as tables can't reach the preview.
- [x] #152: seeding on a device with prior events stamps with the device clock, which can still hide one field's upgrade (needs a seed marker); two devices seeding different older releases (1.0.0 vs 1.1.0) can keep the 1.0.0 gloss on an untouched field. Done in #189 (d058a4d): the starter seed marker orders seeds by release.
- [x] #147: `useAudioController.ts:566` `canPlayAnyAudio` ignores a missing `createTtsProvider` (no shipped platform lacks it). Done in #184: `canPlayAnyAudio` now checks `createTtsProvider`.
- [x] #156/#158/#162: one shared ticking `now` hook to replace render-time clock reads: LibraryScreen and StatsScreen (`readLocalClock()` hides `Date.now()` from the purity lint), and the five panels kept as `purity` (NoteDetailPane, CoursesPanel, CustomStudySection, StudyFilterPanel, StudySetsSection). StudyScreen's `purity` entry needs care: a ticking `now` changes when a just-due card appears. Also needed if the React Compiler transform is ever turned on in the build. Done in #184: the shared `useNow` hook is in LibraryScreen, StatsScreen and the five panels; StudyScreen is left. StudyScreen done in #205: its queue rebuilds only when its inputs change or a timer or rate/undo/redo stamps it, never on a bare tick, so a card falling due never replaces the one being answered; render tests pin both.
- [x] #156: tests for which tab `initialImportExport` opens and for the `target_retention` draft refill. Done in 347237d (#191): tests for both.
- [x] #156: BrowseScreen stays `incompatible-library` (TanStack `useVirtualizer`) until a library swap. Done in #213: an in-house fixed-row window replaces TanStack Virtual. Initial JS went from 158.47 to 158.22 KB and the Browse chunk from 14.99 to 5.79 KB. The baseline entry came out in #211 (merged 2 Dec).
- [x] #158: DrawQuizPanel resets by array reference and DrawMode builds a fresh `drawableChars` each render, so a reveal resets quiz state (compare by value or memoize); the Hanzi Writer path with stroke data has no unit test. Done in #175: compared by value (the bug predates #158), with render tests in `packages/ui/tests/draw-quiz-rerender.test.tsx`.
- [x] #158: DictionaryPanel platform switch none to service briefly shows 'no-packs'; service to none keeps stale `installedPacks`; render-time reset paths (platform without service/recognizer; installed packs to empty) lack tests. Done in #184: the DictionaryPanel platform switch no longer shows 'no-packs' or keeps stale `installedPacks`.
- [x] #159: stream the Capacitor iCloud, Tauri folder and Tauri iCloud reads (needs chunked Swift/Rust APIs); decompressed JSON is still built whole before `JSON.parse`. Done in #193: all three have `readStream` over chunked native reads (`readFileChunk` in Swift, `icloud_read_chunk` in Rust, plugin-fs `open`/`seek`/`read` for the folder). The decompressed-JSON part is left over below.
- [x] #159: `engine.ts:770` crash-recovery segment re-read through `readStream` has no streaming-transport test. Done in #191: `packages/core/tests/sync-crash-recovery-stream.test.ts`.
- [x] #162: `AppContext` stays `refs` in the baseline (collection lives in refs read during render; needs a provider rewrite). Code done in #206. The baseline entry came out in #211 (merged 2 Dec).
- [x] #162: no render test drives the rewritten Android Back wiring (`FlashcardsApp.tsx:43-60`: non-Study tab goes to Study; Study falls through); the render-time resets in `ClozeMode.tsx:104-110` and `DrawMode.tsx:53-59` have no test that fails on revert; `TypedAnswerPanel.tsx:62-77` re-grade can overwrite the reset if card and a matching preference change in one render (unreachable today because the panel remounts per card). Done in #184 (Android Back) and #196 (the first-commit card resets and the answer view remount): render tests.

## Left over from #175 (draw quiz reset, 2026-11-28)

- [x] A graded draw word that repeats a character in a row (妈妈) never starts the second quiz: the writer effect in `DrawQuizPanel.tsx` depends on `[activeChar, strokeData, cardId]`, none of which change when only `charIndex` advances (likely fix: add `charIndex`, with a test). Reproduced in a render test; older than #175. Done in #184: the writer effect now depends on `charIndex`, with a render test for 妈妈.
- [x] Cancel on the archive preview during a manual refresh (Refresh all, or a row’s Refresh) marks the row failed: `refreshCloudFiles` and `refreshMatchingRow` (`cloudFileSource.ts`) and the package-subscription loop of `refreshAllSources` (`sourceRunner.ts`) record any `ArchiveHoldError` as an error, while a cancelled link keeps the row’s last status (`recordFailedLink`). Recommend the same for a cancelled refresh (`cancelled: true`), saying it was not updated in the status line instead of the error line; a background hold stays as it is. Found by the agy batch audit behind #175. Done in #184: a cancelled refresh keeps the row's last status (`cancelled: true`) and the status line says it was not updated; a background hold is unchanged.

## Left over from wave 1 (#184)

- [x] `useNow` holds `now` for up to 60 s, so a re-render from a sync or an event no longer brings it forward. A learning card due just after a sync can be missing from Library's due count for up to a minute. Consider re-reading the clock when the collection's state version changes. StatsScreen and the five panels have no tick test. Done in #191: `useNow` refreshes when the collection changes, with render tests.
- [x] `DictionaryPanel.tsx` has its own module-level `clockMs()`, which duplicates `eventTimeMs()` in `packages/ui/src/state/useNow.ts`: use the shared one. Done in #191: DictionaryPanel uses `eventTimeMs()`.
- [x] `cloudFileSource.ts` ~529-537: Cancel while linking now reaches `columnMapUnsaved`, but no test covers it, since no current path carries a chosen mapping into a Cancel. Done in #196: `cloud-link-cancel-mapping.test.ts` covers Cancel on a relink carrying a column map.
- [x] `keep-prs-current.yml` has never run on GitHub. The `create-github-app-token` inputs (`client-id`) and `deployment: false` are unchecked. If the `branch-updater` environment is missing, GitHub creates it on the first run with no branch limit. Done 30 Nov: both inputs work (no deployment is recorded). GitHub had created the environment with no branch limit; the owner limited it to `main`. Run 46469786065 merged `main` into the pull request that ticks this item (#200, one commit behind), and CI started on the App's commit without approval.

## Left over from wave 2 (#189, #191)

- [x] W5: the cold-start replay path in `apps/web/src/main.tsx` (`snapshotNeedsLogReplay`) has no test of its own. Done in #196 and #198: `planColdStart` (`apps/web/src/cold-start-replay.ts`) has unit tests, and #198 adds boot-level tests for current, old-format and gapped snapshots.
- [x] W5: format 2 snapshots written after #146 also trigger one full log replay per device on first load (cost, not a bug). Left as is (checked 2026-11-30 in #205): nothing in a version 2 snapshot tells one written from scratch by a build with #146 from one that build wrote after hydrating an older snapshot, so skipping the replay would need a new marker and risks keeping a bad register. The cost is one replay per device, once: the resave then writes format 3.
- [x] W6: pin a test for a fresh newer-release seed against an older upgrade (SEED_WALL before the marker). Done in #196: pinned by a test in `starter-upgrade.test.ts`, which also fixes the "stamped at the device clock" assertion.
- [x] W6: restore the "Known gap" sentence in `packages/core/src/events/starter-upgrades.ts`. Done in #196.

## Left over from wave 3 (#193)

- [ ] `ICloudDocumentsPlugin.readFileChunk` (Swift) has never been compiled: #193 was written on Windows. The first Xcode build or iOS CI run should confirm it. Both native chunk reads (`readFileChunk` on iOS, `icloud_read_chunk` on macOS) also need an on-device sync run, alongside the iCloud pre-download check under Sync (#140, #141).
- [x] #159 remainder: the sync codec still builds the whole decompressed JSON of a segment or snapshot before `JSON.parse`. Only the compressed bytes stream. Done in #202 and #203: segments parse line by line and snapshots through an incremental parser while they decompress; peak memory on a synthetic 250k-card snapshot fell from 497 to 325 MiB, parsing about 2x slower than native.
- [x] Chunked native reads reopen the file for every chunk. That is safe only because the engine streams just write-once segments and snapshots. If a head or the manifest ever goes through `readStream`, give the native APIs a handle (open, read, close) instead. Done in #201: `openSyncChunkStream` refuses every path except write-once segments and snapshots, so a head or the manifest can't be read torn.
- [x] `pullDrivePackage` never clears `columnMapUnsaved`, and `preparePull` skips the unchanged-content-tag shortcut while it is set, so a `.flashpkg` row carrying the flag would re-download and re-import on every refresh. No UI path sets it on a package row today. Fix: delete the flag in `pullDrivePackage`, or set it only for table rows. Low priority (found in #196). Done in #201: cleared after a successful package pull.
- [x] W6: an unsynced edit can lose to a later-clocked seed (plain last-writer-wins). Done in #208: an unsynced user edit always beats a starter seed. Open questions are under "Decisions needed (wave 6, #208, #209)".
- [x] W8: the heredoc `<<` loop in `tools/hooks/hookspath-ask.mjs` is still quadratic (40k `<<` takes 26 s). Done in #197.
- [x] `hookspath-ask.mjs`: `joinLines` treats a trailing `^` or backtick as a line continuation in every shell, so in Bash `echo x^` with `git -c alias.x=y status` on the next line is joined into one line, and the hook passes it. Join on `^` and a backtick only where the shell is cmd or PowerShell, or check each line both joined and as written. Found in #197; the same before it. Done in #201: the hook checks the command as written and joined, and asks if either matches.

## Left over from wave 5 (#201–#203)

- [x] `hookspath-ask.mjs` in the four other repos (Diagnoser, blockchain-technology-course, terminal-dusk, YODC) still trails flashcards' 306e5d1 (#201, line continuations read both ways). Port it the way #197 was synced. Done: diagnoser#27, blockchain-technology-course#90, terminal-dusk#796 and Ye-Olde-Dungeon-Crawler#138, all merged.
- [ ] The incremental snapshot parser (#202, #203) has only run on V8 (Node). Check memory and speed, and the long-number path, on a real device with JavaScriptCore (iOS Safari or the Capacitor iOS shell) and on a real 20k-card collection, alongside the existing on-device sync checks.

## Left over from wave 6 (#206–#214)

Done in wave 6:

- [x] An edit that changed only a card's tags kept its stale choice options. Done in #209: the options refresh when the card's tags change.
- [x] Raise the coverage thresholds now that tests cover more. Tests done in #214: coverage is now about 77.96 / 68.30 / 71.91 / 79.63. The threshold raise to 75/66/69/77 merged in #212 (2 Dec, rail audit verdict `merge`).

Backlog:

- [x] W6 known limit: a legacy starter seed written before the seed flag existed (off-epoch, unflagged) still beats a newer flagged seed. Accepted unless the owner says otherwise: see "Decisions needed (wave 6, #208, #209)" (#208).
- [x] Browse: no unit test covers the deck-filter reset during render while Browse is mounted. No UI path reaches it today (#213). Done in e9aa901 (#281, 9 Dec).
- [ ] Flaky test: `apps/web/tests/writer-handoff.test.ts` > takeOver > "keeps waiting while the writer says it is still handing over" (50 ms rounds) failed once under parallel load during a pre-push `pnpm verify`. It passes alone.
- [ ] CI flake: the Native builds iOS `xcodebuild` step failed once on #213 and passed on a re-run. Only JS changed.
- [ ] Native chunk reads open, read and close the file for every chunk in `platform-capacitor` and `platform-tauri`; give them a handle (open, read, close). Not started in wave 6. Lower priority, since #201 already blocks reads of non-write-once paths.
- [ ] CodeQL for Kotlin and Swift: needs a workflow change, which is a rail and the owner's call. Filed, not done.
- [x] Sonar sweep and an `eslint-suppressions.json` shrink: the wave 6 WIP (2e5d745) landed in #219 (2 Dec): `Readonly` props, the loop-counter, nested-ternary, promise and template fixes, and 78 suppressions pruned (pinned count 673 to 595). The two behaviour-changing suggestions stay skipped on purpose: `checksum.ts` (`| 0` to `Math.trunc`) and `delivery-orders.ts` (`s || 1` to a default parameter).
- [ ] What is left of the Sonar sweep, as of 2 Dec after #219: 595 suppressions in `eslint-suppressions.json`, mostly `sonarjs/cognitive-complexity` (110), `no-alphabetical-sort` (89), `deprecation` (88), `no-nested-conditional` (76), `void-use` (49), `no-nested-assignment` (35) and `super-linear-regex` (29). SonarCloud lists 738 open issues on main (118 critical, 197 major, 423 minor). Each suppression removal is its own tightening PR. For `no-alphabetical-sort`, use `compareCodeUnits`, never `localeCompare` (AGENTS.md).
- [x] Sonar minor S7758 on `packages/core/src/ids.ts:37-38` (`charCodeAt` vs `codePointAt`): won't fix. The code reads ASCII hex digits, so `charCodeAt` is right (9 Dec run).
- [x] Security: the `ws` (GHSA-37g9-w4hg-h9qr) and `tar` (GHSA-25mm-r35j-6hgm) high advisories that failed CI's Security / audit job. Done in #218 (2 Dec): overrides for both, plus `terser`. The cleanup left is the `tar@8.0.5` item under "Dependency exemptions to remove".
- [x] Playwright QA sweep across the viewport matrix (320 to 1920 px). Done 2 Dec: 16 screens (onboarding, both onboarding steps, Study in flip front/back, typed, choice, listen and cloze, Library, Deck Options, import, Words, Dictionary, Pages, Stats, Settings) at 320, 360, 390, 844x390, 768, 1024, 1280, 1440 and 1920 px, with no console errors. It fixed four layout bugs with e2e tests (`tests/e2e/layout-qa-sweep.spec.ts`): the Words toolbar overflowed sideways from 640 to 844 px, the typed-answer Check button was cut off at 320 px, the Deck Options "optional cards" names were cut to one letter at 320 px, and Dictionary definitions got half the card at 320 px. What it found but left is listed under "Left over from the QA sweep".
- [x] Pending rail audits: #211 and #212 each got rail audit verdict `merge` and merged on 2 Dec.

## Left over from the QA sweep (2 Dec)

- [x] Study, choice mode on a 320x640 phone: the fourth option sits under the card's lower edge. It is reachable by scrolling inside the card and by the 4 key, but it is not visible. Done (decision 1 below): on screens up to 700 px tall the options use the 2x2 grid that wide screens use, with compact rows that keep the 44 px touch target. All four now fit at 320x640 and 360x640, and at 320x568 once the first-run swipe tip is dismissed (with the tip showing, two rows show and the card scrolls).
- [x] Choice mode, short phones: a meaning much longer than the sample deck's wraps to 3 or more lines in the 2x2 grid, and the fourth option can drop below the card edge again. The card still scrolls and the 4 key still works. Clamp option text to 2 lines on short screens, or fall back to one column when an option is long. On a desktop window under 700 px tall the compact rows also apply; that is acceptable, or add `max-sm:` to keep them to phones. Done in e29fe4b and ea09736 (#281, 9 Dec): option text clamps to two lines, and the tooltip shows the card text.
- [x] Dictionary split view (about 1024 px): in the narrow list column, a three-syllable headword such as 한국어 breaks mid-word ("한국" / "어") beside the Details and Add buttons. Cosmetic; `word-break: keep-all` on the headline plus letting the buttons wrap below would fix it. Done in b296603 (#281, 9 Dec).
- [x] Study, listen mode at 320 px: the "Slow 0.75×" button sits on the card's bottom border with no padding. Cosmetic. Done in #275 (8b51810, 9 Dec).
- [x] Words at 320 px: the deck and state filters sit right-aligned with empty space on their left. Cosmetic. Done in #276 (9 Dec).

## Decisions (QA sweep)

Decided 3 Dec. Owner in chat: "Approve all recommendations".

1. **Choice mode on small phones: show all four options without scrolling?** Yes. Tighter one-column rows alone could not fit four 44 px options into the 204 px card body at 320x640, so short screens (up to 700 px tall) use the 2x2 grid that screens 640 px and wider already use, with compact rows and slightly smaller option text.
2. **Flip study shows three rating buttons (Again, Good, Easy) by default, with no Hard.** Kept as it is. Settings, Rating buttons mode still offers 4 and 2.

## System review 2026-11-28 (#4, owner: "I approve 2-5")

- [x] **Owner: require branches to be up to date before merging.** Done 29 Nov: ruleset "Protect main" (27762415) has `strict_required_status_checks_policy: true`. Check: `gh api repos/astevegreen/flashcards/rules/branches/main --jq '.[]|select(.type=="required_status_checks").parameters.strict_required_status_checks_policy'` prints `true`. The one-liner first given here broke in Windows PowerShell 5.1, which mangles the `"` inside a `--jq` argument; run such commands from pwsh 7 or Git Bash, or write the JSON to a file and pass `--input <file>`.
- [x] **Then drop CI on the push to main.** Done in the Stop-gate PR: `ci.yml` runs on pull requests, a weekly `schedule:` on main (starter-deck drift, runner images) and `workflow_dispatch`, with one concurrency group per branch. Caches a PR can read are saved on main, now only weekly: after a lockfile or starter-source pin change, PRs miss them (and download the starter sources live) until that run, so start CI on main by hand then (`gh workflow run ci.yml --ref main`).
- [x] **Keep behind PRs moving now that merges need an up-to-date branch.** With strict checks, a PR whose auto-merge is on stops as "behind" whenever another PR lands first, and nothing merges `origin/main` into it: not this repo's agents once their session ends, and Dependabot rebases only on a conflict. Options: a small workflow on the push to main that calls `gh pr update-branch` (merge, not rebase) for each open PR with auto-merge on, CI then runs on the update; or `@dependabot rebase` for Dependabot PRs (the owner posts it: Dependabot ignores the App's comments). Recommendation: the workflow, limited to PRs with auto-merge on and not labelled `held`. Built in #184: `.github/workflows/keep-prs-current.yml` and `tools/keep-prs-current.mjs`, which only list behind PRs until a GitHub App token is set up (see "Decisions needed (wave 1, #184)").

## Needs the owner (hands-on)

Everything here needs a real device, a real account or sign-in, or a design call. Items moved here from other sections leave a one-line pointer where they were.

### Real devices and services

Only Chromium Playwright with faked endpoints has covered these (moved from "Not verified on real devices or services").

- [ ] Listen on a device to the dictionary speaker reading the 음훈 (물 수) for Hanja and the kana reading for JMdict entries; if they sound right, switch the speaker from the headword (#138).

- [ ] **`@flash/capacitor-secure-storage` on devices.** Its Java and Swift code now compiles in CI (`.github/workflows/native.yml`: Gradle `assembleDebug` and an unsigned Simulator `xcodebuild`, PR #10). On a real Android 16 tablet (`SM_X400`, SDK 36, 2026-11-24), launch verified `FlashSecureStorage` initialization, legacy-pref cleanup (`GOOGLE_LOGIN_F13oz0I_SHARED_PERF.xml`, `CapgoOAuth2ProviderPrefs.xml`), and `app.flashcards.securestorage.xml` matching `backup_rules.xml` / `data_extraction_rules.xml`. Still to check on an unlocked device: interactive Keychain/Keystore set/get round trip, Custom Tabs OneDrive redirect (including WebView < M130), plaintext token migration on upgrade, and CapacitorHttp refresh against real Entra.
- [ ] Capacitor `pickFile({ maxBytes })`: `@capawesome/capacitor-file-picker` with `readData: false`, then `Filesystem.readFile` on the returned path (an Android `content://` URI or an iOS temporary file). Never run on a device.
- [ ] Recheck the capgo plugin's internal plaintext key names (`packages/platform-capacitor/src/secure/secure-store.ts` and the native allowlists) on every `@capgo/capacitor-social-login` upgrade. They are pinned for 8.7.x.
- [ ] Add-device QR codes scanned with a real phone camera, and the `flashcards://add-device` deep link opened on Android and iOS. **Windows Tauri release verified (2026-11-24):** `flashcards://` registered in `HKCU\Software\Classes\flashcards`, and both cold-start and warm-start (`tauri-plugin-single-instance` forwarding) `flashcards://add-device` links routed to Settings and displayed the provider prompt. Android intent filters (`picker-callback`, `oauth`, `add-device`) confirmed via `dumpsys package` on Android 16; interactive open still pending unlocked device test.
- [ ] Real iCloud Drive sync on macOS, and a signed Mac build (PR #22 is compiled in CI only).
- [ ] Capacitor shell running the language-aware menus (still pending unlocked device test). **Windows Tauri release verified (2026-11-24):** toggling Japanese in `Settings > Languages` dynamically revealed/hid Japanese typed-mode (`Hiragana = Katakana`) and Japanese language options.
- [ ] Second device fully synced within 2 minutes with one sign-in (the Phase 14 target). It has not been measured, because the e2e sign-in is faked.
- [ ] Tauri loopback Microsoft sign-in end to end, including whether `tauri-plugin-http` sends an `Origin` header that Entra rejects (AADSTS9002327).
- [ ] Capacitor Microsoft sign-in on Android and iOS. From reading the code, `SocialLogin.initialize` with only the oauth2 config re-creates only that provider and keeps the Google config, but this hasn't been seen on a device.
- [ ] OneDrive download and upload-session URLs allowing CORS from the Capacitor and Tauri WebView origins.
- [ ] Real Microsoft Graph and Entra behaviour, against a real app registration (`docs/setup-microsoft.md`).
- [ ] iOS WKWebView module Workers loaded from the `capacitor://` scheme.
- [ ] Real Anki 23.x/24.x `anki21b` exports. The fixture is synthetic, and its schema-18 DDL was written from memory.
- [ ] Real Android, iOS, macOS, Windows and Linux shells.
- [ ] **Single-writer tab (#100, #107):** Not verified in Safari, Firefox, Capacitor or Tauri, or in a real browser for a stolen lock or an old tab whose lazy chunk 404s after a deploy. Chromium 156 does reject a stolen holder's `request()` promise with `AbortError`, as the spec says. #107 is Chromium e2e only.
- [ ] Real Google Drive, Dropbox, OneDrive and iCloud sign-ins and syncs.

### Accounts, keys and settings

- [ ] **우리말샘: drop examples with a cited source (출전) before building the pack.** NIKL's copyright policy (https://kdict.korean.go.kr/info/copyright) keeps those with the original author; `parseUrimalsamJson` / `parseUrimalsamXml` keep every example. The download needs a NIKL account (unconfirmed menu: 내 정보 관리 > 사전 내려받기), and the field that holds 출전 is unknown until there is a real export.
- [ ] **Kaikki's Korean JSONL is marked "DEPRECATED … will be removed in the near future"** (seen 2026-12-02, https://github.com/tatuylonen/wiktextract/issues/1178). The 2026-10-30 extraction is in the local `.cache`; a later refresh may need Kaikki's raw data instead.
- [ ] **Time a full KRDict install in a real browser.** 54,870 entries took about 38 s to install under `fake-indexeddb` in Node (2026-12-02), which says little about Chrome or a phone.
- [ ] **Publish the Korean packs (owner).** CI now builds KRDict and Kaikki from the `manual-sources` release and refuses a deploy that drops a live pack (`docs/publishing-packs.md`). Owner steps left: create the release and upload `krdict-<date>.zip` (and `kaikki-ko-<date>.jsonl.gz`), and set up the Cloudflare Pages project, variable and secrets. Until then the deploy job is skipped, so no pack of any language is live (`flashcards-packs.pages.dev` doesn't resolve, 2026-12-03).
- [x] **Check the KRDict topic attribute names on a real export.** Done on the 2026-11-19 export: `semanticCategory` (44,510 entries, with a raw `>` in the value that the parser used to choke on) and, misspelled upstream, `subjectCategiory` (6,381 values). 44,600 entries now have topics. Original: The parser accepts `subjectCategory` / `semanticCategory` and the Korean labels (`주제 및 상황 범주`, `의미 범주`). If the first `build-packs.mjs --full` run gives no topics, find the real names in the XML and add them to `KRDICT_SUBJECT_CATEGORY_ATTS` / `KRDICT_SEMANTIC_CATEGORY_ATTS` in `scripts/packs/upstream-parsers.mjs`.
- [x] **Measure the full KRDict pack.** Done 2026-12-02 (export of 2026-11-19): 54,870 entries, 7.95 MiB gzipped, 39.69 MiB raw, so it is not sharded and the index question does not arise. The whole `--full` build with Kaikki (2.88 MiB) writes 16,289 files (Pages limit 20,000) in about 1.5 minutes with a 2.0 GiB peak. Original: It has never been built here. `--full` now prints every file's size. **First-syllable sharding is written** (`docs/formats/packs.md`): a dictionary pack over 25 MiB gzipped (or with `--shard <id>`) becomes a version-2 index of search "stubs" plus `.sNN` shards cut at 초성 boundaries. All lookups work from the index; the shards behind the top results load lazily (at most 3 per lookup), and Settings > Packs has "Download all for offline". Still to check once built: that the index itself stays under 25 MiB (about 60% of the pack on the starter sample), and the shard count against the Pages 20k-file limit. Lazy shards and the tunables (3-shard cap, top-12 completion, 2 MiB shards) kept as shipped (2026-11-27).
- **Decided in "Owner decisions open" (2026-11-27).** **Apple Developer account: the owner has none yet.** Signing, notarizing, wiring the entitlements and real iCloud tests wait until there is one. An account (Apple Developer Program) is also needed for any iOS or Mac store release, so it is on the launch path anyway.
- **Decided in "Owner decisions open" (2026-11-27).** **Dependabot alert 3 (`glib` 0.18.5, Rust, `apps/desktop/src-tauri/Cargo.lock`): no fix here.** It comes in through Tauri's Linux GTK stack (gtk-rs 0.18); the patched glib 0.20 needs Tauri/wry to move to gtk-rs 0.20+. The unsound API (`VariantStrIter`) is not called by app code. Bump when Tauri does, or dismiss the alert as tolerable risk (owner's call).
- **Decided in "Owner decisions open" (2026-11-27).** **Korean example sentences: not added (no compatible source).** The `example` field stays empty rather than invented. Checked 2026-11-25: Wikidata lexeme usage examples (P5831, CC0) exist on only 7 of the 204 pinned lexemes. KRDict 한국어기초사전 examples are CC BY-SA 2.0 KR (share-alike, rejected). Tatoeba is CC BY 2.0 FR (some CC0): no share-alike, but it needs per-sentence attribution, has no pinned release (weekly exports only), and matching inflected Korean to a NIKL headword needs morphological analysis; English translations are uneven. Owner decision: accept Tatoeba (CC BY) with a pinned snapshot and per-deck credits, or keep examples empty.
- [ ] **After launch: revisit Tatoeba for Korean example sentences** (owner, 2026-11-27: empty for launch).
- [ ] Add `http://127.0.0.1` as a "Mobile and desktop" redirect URI on the Entra app, then switch `microsoft-loopback.ts` to `127.0.0.1` (review N8).
- [ ] Owner chores: delete the empty untracked `packages\ui\src\utils` in the main checkout. (`Korean-w9-base` and `Korean-w9-main` were gone by 2026-11-26.)
- [x] **Generate the Ed25519 licence key and set `VITE_LICENSE_PUBLIC_KEY`.** _(No longer needed — superseded 13 Dec: desktop ships free and unlocked, mobile uses native store IAP only, and hosted web runs in demo/free-tier mode; see `docs/licensing.md`.)_

### Unverified from batch 2026-11-26b

- [ ] A real Anki import of the new CSV (#102): `#notetype:` with an existing and a missing note type, the deck column creating a missing deck, and `&#45;` showing as `-` without affecting the duplicate check.
- [ ] Real Drive, macOS or CP437 zips with non-ASCII names (#102).
- [ ] Whether Excel or Sheets treat fullwidth `＝` as a formula (#102).
- [ ] Whether Excel shows an unguarded grammar entry like `-(으)ㄴ` in the "for other apps" CSV as `#NAME?` (#88). If so, guard every leading `-` in that export too (the `'` prefix is invisible in Excel).
- [ ] `--key-stdin` in a real terminal on Windows and macOS (#103).
- [ ] The picker `state` requirement on a real Android or iOS device (#103).
- [ ] Native shells and real sign-ins after #104 (Capacitor and Tauri were not run; neither were real Google, OneDrive or Dropbox sign-ins).
- [ ] A lock stolen in a real browser while `yieldWriter` runs (#107).
- [ ] A take-over arriving during boot in a real browser (#107).

### Dependency exemptions to remove

- [ ] Run `cap add` once by hand on tar 8 (CI only runs `cap sync`). The `tar` and `ws` overrides and the release-age exemptions are gone (15 Dec 2026): `@capacitor/cli` now asks for tar 8 and `miniflare` for ws 8.23.1, and the lockfile still holds tar 8.0.5.
