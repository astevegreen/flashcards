# Store Listing, Privacy Label, App Review Notes & Sunset Promise

Reference: [design_blueprint.md §11, §12, §15 Phase 8, §16](file:///c:/Antigravity/Korean/docs/design_blueprint.md)

---

## 1. Store Copy & Purchase Model (§12.1)

- **Title:** glōssa — Local-First Language Flashcards
- **Subtitle:** Offline FSRS flashcards for Korean, Japanese, Chinese & Hanja
- **Pricing Model:**
  - **Desktop (Windows — Microsoft Store & direct installer):** Completely free and unlocked — unlimited decks, every study mode, offline dictionaries, and cross-device cloud sync (`Google Drive appDataFolder`, `Dropbox App Folder`, `OneDrive App Folder`, `iCloud Drive`, or local folder), plus Google Sheets/Docs live sync.
  - **Mobile Free Download (Google Play / Apple App Store — Starter Tier):** One local deck of your own plus the curated starter decks (which never count toward it), full offline study (`Flip`, `Typed`, `Choice`, `Cloze`, `Listen`, `Draw`), FSRS-6 scheduling, offline dictionaries & handwriting lookup, `.flashpkg` import/export.
  - **Mobile One-Time Unlock (`unlock_full` non-consumable IAP on Google Play / Apple App Store):** Unlimited decks, cross-device cloud sync, and Google Sheets/Docs live sync on that store's devices. Zero recurring subscriptions.
  - **Hosted Web / PWA (Demo / Free Tier):** Starter decks + one local deck of your own, offline study, no cloud sync.
  - **Personal / Family Builds:** `VITE_ENABLE_LICENSE_GATE=false` disables the license gate completely.

---

## 2. Privacy Label & Zero-Tracking Disclosure (§13)

- **Data Not Collected:** The developer operates zero backend databases, zero user accounts, and zero analytics or crash-telemetry SDKs.
- **User-Owned Storage Only:** Study history, decks, notes, media, and optional OAuth/API tokens stay strictly on the user's device and inside the user's own selected storage provider (`Google Drive appDataFolder`, `Dropbox App Folder`, `OneDrive App Folder`, `iCloud Drive`, or local folder).

---

## 3. App Store / Google Play Review Notes (§11)

- **Guideline 4.8 (Sign in with Apple):** Not applicable — the app has **no developer user accounts** or login wall. Google Drive, Dropbox and Microsoft OneDrive are optional user-initiated cloud storage connectors (the user can study 100% offline forever without connecting any cloud provider).
- **Google Picker on Native Shells:** Because Google Picker (`docs.google.com/picker`) is web-only, Capacitor Android/iOS and Tauri desktop shells open the static `/picker.html` page on the app's HTTPS domain in the system browser (`ASWebAuthenticationSession` / Custom Tabs) and return selected Drive `drive.file` file IDs via the `flashcards://picker-callback` deep link.
- **Native Handwriting:** On Capacitor mobile builds, `CapacitorMlKitInkRecognizer` delegates timestamped stroke data to on-device Google ML Kit Digital Ink Recognition with offline model caching.

---

## 4. Sunset Promise & EULA Clause (§12.2)

If active development or maintenance ever stops:

1. **Offline Forever:** Every installed copy continues functioning offline indefinitely. All FSRS scheduling, study modes, local storage (SQLite / IndexedDB), `.flashpkg` import/export, and local folder sync require zero developer servers.
2. **User-Owned Sync Continues:** Google Drive `appDataFolder`, Dropbox App Folder, OneDrive App Folder, iCloud Drive, and desktop folder sync operate directly between the user's device and the user's own cloud account. On Capacitor/Tauri native builds, Google and Microsoft OAuth refresh directly against Google's and Microsoft's OAuth servers with zero token-helper Worker dependency (OneDrive on the web/PWA does need the token-helper).
3. **Final Open & Unlocked Release:** The developer commits to publishing the complete source code and a final build with the `unlock_full` license gate removed.
4. **Open Documented Formats:** `.flashpkg`, `sync/v1/`, and event schema specifications remain documented in [`docs/formats/`](./formats/README.md).

---

## 5. Store Screenshots & Asset Matrix

Run `pnpm build && pnpm screenshots:store` (set `E2E_PORT` when running alongside another worktree) to generate deterministic Light and Dark store screenshots into `store-screenshots-out/<store>/<device>/<theme>/` using curated Korean (with Hanja), Japanese (with furigana), and Mandarin (with tone-colored pinyin) decks plus a 14-day review history:

| Store           | Target              | Output Resolution                 | Themes       |
| --------------- | ------------------- | --------------------------------- | ------------ |
| Google Play     | `phone`             | `1081 × 1921` (`412×732 @2.625x`) | Light & Dark |
| Google Play     | `tablet-7in`        | `1200 × 1920` (`600×960 @2x`)     | Light & Dark |
| Google Play     | `tablet-10in`       | `1600 × 2560` (`800×1280 @2x`)    | Light & Dark |
| Apple App Store | `iphone-6.7in`      | `1290 × 2796` (`430×932 @3x`)     | Light & Dark |
| Apple App Store | `ipad-12.9in`       | `2048 × 2732` (`1024×1366 @2x`)   | Light & Dark |
| Microsoft Store | `desktop-1920x1080` | `1920 × 1080` (`@1x`)             | Light & Dark |
| Microsoft Store | `desktop-1366x768`  | `1366 × 768` (`@1x`)              | Light & Dark |

Icon dimensions, Android adaptive icon XML, iOS light/dark `AppIcon` & `Splash` catalogs, Tauri store logos, and brand consistency are verified by `scripts/tests/store-assets.test.mjs` (part of `pnpm test:tools` and `pnpm verify`).
