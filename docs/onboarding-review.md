# Onboarding & Setup Review (Phase 14)

Phase 14 is the store-launch gate: the app doesn't go to the stores until this review passes
(`docs/design_blueprint.md`, "Phase 14"). This document holds the audit. It has two parts:

1. **Developer-measured baseline** (filled in below). Automated Playwright runs on a developer
   machine. It is a regression guard for the code, **not tester results**.
2. **Real-device audit with non-technical testers** (to do). This is the audit Phase 14 asks for.
   Nothing in part 1 replaces it.

## Status

- [x] Developer-measured baseline for "new user: first card on screen" (2026-11-22).
- [ ] Real-device audit with non-technical testers (all flows below).
- [ ] Fixes from the audit.
- [ ] Sign-off.

## 1. Developer-measured baseline (not tester results)

> **Not tester results.** These figures come from Chromium driven by Playwright on the developer's
> Windows PC, against the production preview build (`pnpm build`, then `vite preview` on
> `127.0.0.1`). The tests know where every button is and tap instantly, and no install, app store,
> network latency or first-run OS prompt is involved. They show that the code path meets the
> targets. They say nothing about how long a real person takes. They are **not** a substitute
> for the real-device audit in part 2.

Measured 2026-11-22 by `tests/e2e/phase14-first-card.spec.ts` (Chromium Playwright, Windows 11,
fresh browser context with empty storage, production preview build):

| Run                              | Taps | Time from `page.goto` to first card visible | Sign-ins |
| -------------------------------- | ---- | ------------------------------------------- | -------- |
| Desktop viewport 1280×720, mouse | 2    | 0.40 s                                      | 0        |
| Phone viewport 390×844, touch    | 2    | 0.48 s                                      | 0        |

The taps were "Korean" (first in the language list) and the first starter deck. The test fails if
the flow needs more than 3 taps or takes 30 s or more (the Phase 14 target), and also if it takes
10 s or more, a regression bound well inside the target, so a large slowdown is caught long before
the target is at risk. Times vary between runs and machines; treat them as an order of magnitude.

What the baseline covers, as automated checks (all in `tests/e2e/`):

- `phase14-first-card.spec.ts`: first launch to the first card (taps and time), Korean first in the
  language list, English then Korean on a Korean-locale device, and Reset Local Device Data
  offering onboarding again.
- `phase13-onboarding.spec.ts`: onboarding steps, skip, the empty screen's "Bring my cards" and
  "I already use this app: sync my devices" buttons, and the one-time "Sync my devices" prompt
  after the first finished session (it never moves the study controls).
- `phase14-add-device-sync.spec.ts`: "Sync my devices" defaults, the add-device QR code and link
  (provider and collection only), a second device joining through the link (OneDrive faked end to
  end) and being told whether it reached the same collection (and dismissing that notice), an
  empty new device joining through the link and the sign-in redirect without ever being offered
  onboarding, malformed links being ignored, and the prompt for collections that did not come
  through onboarding.

Not measured here: "second device fully synced ≤ 2 min with exactly one sign-in". The automated
OneDrive run uses an instant fake sign-in, so its timing means nothing for real people.

## 2. Real-device audit (to do)

Phase 14 asks for every first-run path to be walked on real devices, measured with non-technical
testers rather than developers.

### Recruiting testers (draft; the owner sends it)

Aim for 3–5 people who have never seen the app, on their own phones, ideally a mix of Android and
iPhone and at least one person who already studies Korean, Japanese or Chinese. Android testers can
also count toward the 12 that Google Play's closed test needs for 14 days.

> Hi! I'm building a flashcard app for learning languages (Korean, Japanese, Chinese and more),
> and I'd love 20 minutes of your time to try it before it goes into the app stores.
>
> You don't need to know anything about it. I'll send you a link to install it; then I'll ask you
> to do a few everyday things (start learning, study a few cards, set it up on a second device if
> you have one) while you say out loud what you're thinking. There are no wrong answers: if
> something confuses you, that's the app's fault, and it's exactly what I need to find.
>
> It works offline and doesn't collect your data. If you're on Android, I'd also ask you to keep it
> installed for two weeks (you don't have to use it every day) so it can pass Google's test period.
>
> Could you do a session in the next week or two? Reply with a couple of times that suit you, and
> whether you use Android or iPhone.

### Owner device session (Tue 15 Dec, afternoon, 30 minutes)

Pixel 9 Pro and Galaxy Tab, with a build from `main` that day:

- [ ] Sign-in (Google) on both devices.
- [ ] A licence-tester purchase of the unlock (needs the Play Console app and its `unlock_full`
      product).
- [ ] A restore from backup: the restored device gets its own device ID and loses no review.
- [ ] Allow notifications once, set the daily reminder, reboot, and check the reminder still fires.
- [ ] Gboard: Enter twice in a typed answer submits once and doesn't rate the card.

### Devices

| Device                    | OS version | App build | Tester | Date |
| ------------------------- | ---------- | --------- | ------ | ---- |
| Android phone (fresh)     |            |           |        |      |
| iPhone (fresh)            |            |           |        |      |
| Windows PC                |            |           |        |      |
| Tablet                    |            |           |        |      |
| Foldable (cover + inside) |            |           |        |      |

### Targets

| Target                                                          | Measured | Pass? |
| --------------------------------------------------------------- | -------- | ----- |
| First card on screen ≤ 30 s after install                       |          |       |
| First card on screen in ≤ 3 taps after install, with no sign-in |          |       |
| Second device fully synced ≤ 2 min                              |          |       |
| Second device needs exactly one sign-in                         |          |       |
| Zero terminal commands                                          |          |       |
| Zero hand-copied keys or tokens                                 |          |       |
| Zero app-specific passwords                                     |          |       |

### Flows

For each flow, log every screen, tap, permission prompt, sign-in, consent screen, app switch and
piece of typed text. Each one has to justify itself; otherwise it is removed, deferred or
automated. Copy the step table once per device.

#### New user

| #   | Screen | Action (tap / type / prompt / sign-in / consent / app switch) | Needed? Why | Fix |
| --- | ------ | ------------------------------------------------------------- | ----------- | --- |
| 1   |        |                                                               |             |     |

Time to first card: \_\_\_ s. Taps: \_\_\_.

#### Second device

Start from a device that already syncs: Settings, Cloud Sync, **Add a device**, then scan the QR
code (or open the link) on the new device.

| #   | Screen | Action | Needed? Why | Fix |
| --- | ------ | ------ | ----------- | --- |
| 1   |        |        |             |     |

Time to fully synced: \_\_\_ s. Sign-ins: \_\_\_.

#### Import from Flashcards Deluxe or Anki ("Bring my cards")

| #   | Screen | Action | Needed? Why | Fix |
| --- | ------ | ------ | ----------- | --- |
| 1   |        |        |             |     |

#### Restore from backup

| #   | Screen | Action | Needed? Why | Fix |
| --- | ------ | ------ | ----------- | --- |
| 1   |        |        |             |     |

#### Restore purchase

| #   | Screen | Action | Needed? Why | Fix |
| --- | ------ | ------ | ----------- | --- |
| 1   |        |        |             |     |

### Known gaps to check during the audit

- **macOS iCloud transport is unsigned and untested on a Mac.** Built in PR #22 and compiled in CI,
  but signing, notarizing, entitlements and real iCloud Drive sync wait on an Apple Developer
  account. On unsigned Mac builds, "Sync my devices" hides iCloud Drive and defaults to Google Drive.
- **Native add-device deep links are unverified on real devices.** Native shells (Android, iOS,
  Tauri) now show a QR code and a `flashcards://add-device` deep link (PR #20), but scanning with a
  real phone camera and opening the link on Android, iOS and desktop have not been tested yet. App
  Links and universal links wait on the §16 domain decision.
- **Sign-in screens are the provider's.** Count Google, Microsoft and Dropbox consent screens as
  steps; they can't be removed, only explained.

## 3. Fixes made

| Date       | Finding                                                  | Fix                                                                                         |
| ---------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 2026-11-22 | Sync set-up meant picking from a row of providers        | One "Sync my devices" button: iCloud where available, otherwise Google Drive; others listed |
| 2026-11-22 | A second device had to know which provider to choose     | Add-device QR code and short link (provider + collection only, never tokens)                |
| 2026-11-22 | The language list followed sample-deck order             | Korean first; English, then Korean, on a Korean-locale device; nothing preselected          |
| 2026-11-22 | Collections from before onboarding never got the prompt  | The one-time "Sync my devices" prompt covers every device with cards and no sync            |
| 2026-11-22 | Reset Local Device Data didn't re-offer onboarding       | Reset clears the onboarding record, like a fresh install                                    |
| 2026-11-22 | The empty screen offered sample decks next to onboarding | Removed; "Bring my cards" and "I already use this app: sync my devices" remain              |
| 2026-11-22 | A new second device saw onboarding during its first sync | Onboarding waits until the device has finished its first sync or forgotten the link         |
| 2026-11-22 | The "different collection" notice could not be dismissed | It has a Dismiss button, which forgets the stored add-device link on that device            |

## 4. Sign-off checklist

- [ ] Every flow above walked on every device in the table, by non-technical testers.
- [ ] Every target in the targets table measured and met (or a fix logged and re-measured).
- [ ] Every step in every flow justified, or removed, deferred or automated.
- [ ] Sign-in always goes through the system account picker or the provider's own page; the app
      never sees a password.
- [ ] Permissions are asked just in time (notifications only when reminders are turned on, folder
      access only when a folder is linked).
- [ ] Power-user tools (CLI, MCP server) appear nowhere in user onboarding.
- [ ] Compliance checklist in the blueprint re-verified against current store policy.
- [ ] Signed off by: \_\_\_\_\_\_\_\_ Date: \_\_\_\_\_\_\_\_
