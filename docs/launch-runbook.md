# glōssa 1.0 Owner Launch Runbook

Every code, performance, polish, chaos-test, and screenshot step is merged on `main`. This page lists the remaining **owner-only** actions in execution order.

---

## 1. Create GitHub Environments & Move Secrets

Create two environments in **GitHub → Settings → Environments**:

| Environment   | Protection Rules                                                                                                  | Workflows Using It                                                           | Secrets / Variables to Move Here                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`release`** | Deployment branches/tags: selected tag pattern `v*`, plus `main` for runs you start by hand. No required reviewer | `release-desktop.yml` (`direct`, `store`), `release-android.yml` (`bundle`)  | **Android signing:** `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` <br>**Windows signing & updater:** `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `WINDOWS_CERTIFICATE_PFX_BASE64`, `WINDOWS_CERTIFICATE_PASSWORD`, `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` <br>**Desktop OAuth secret:** `VITE_GOOGLE_DESKTOP_CLIENT_SECRET` |
| **`deploy`**  | Deployment branches: `main` only                                                                                  | `deploy-web.yml` (`deploy`), `publish-packs.yml` (`deploy-cloudflare-pages`) | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`                                                                                                                                                                                                                                                                                                                                                                                       |

Until both environments have their rules and the repository copies are gone, the keys are no better protected than before. In this order:

1. **Have the originals ready.** GitHub never shows a saved secret again, so moving one means entering it again from your own copy (keystore, certificate, passwords, API tokens). If an original is missing, leave that secret at repository scope until you find or replace it.
2. **Create `release` before the first `v*` tag.** A run that names a missing environment creates it with no rules. `deploy` already exists that way, so add its `main`-only rule.
3. **Add the secrets to their environment,** and leave the repository copies in place for now. The environment's value wins when both exist.
4. **Run each workflow once** (`release-desktop.yml`, `release-android.yml`, `deploy-web.yml`, `publish-packs.yml`) from `main`.
5. **Delete the repository copies** of the secrets listed above, then run each workflow once more, because only this run proves that the environment has them all. Until they are deleted, a workflow on any branch can still read them.

There is no approval step (owner, 26 Dec 2026), so releases need no extra click. The gap that leaves: whoever can push a `v*` tag can use the release secrets. To close it later, add yourself as Required Reviewer on `release`; each release then waits for you to approve the desktop run and the Android run.

Keep public `VITE_*` client IDs (`VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_DESKTOP_CLIENT_ID`, `VITE_GOOGLE_IOS_CLIENT_ID`, `VITE_GOOGLE_API_KEY`, `VITE_PICKER_PAGE_URL`, `VITE_TOKEN_HELPER_URL`, `VITE_DROPBOX_APP_KEY`, `VITE_MS_CLIENT_ID`, `VITE_MS_TENANT`, `VITE_PACK_CATALOG_URL`, `VITE_STARTER_CATALOG_URL`, `VITE_ENABLE_LICENSE_GATE`, `VITE_STORE_LICENSE_KEYS`, `VITE_LICENSE_PUBLIC_KEY`) and plain variables (`CLOUDFLARE_PAGES_PROJECT`, `AZURE_SIGNING_*`, `TAURI_UPDATER_PUBKEY`) at **repository scope** so all release/deploy jobs share them. In particular, `CLOUDFLARE_PAGES_PROJECT` **must** remain a repository variable (not inside `environment: deploy`) because `publish-packs.yml` evaluates it in `build-and-validate` and in the `deploy-cloudflare-pages` job-level `if:` condition before entering the `deploy` environment.

---

## 2. Offline Dictionary Packs (`manual-sources` & Cloudflare Pages)

Reference: [publishing-packs.md](./publishing-packs.md)

1. Confirm the GitHub Release tagged **`manual-sources`** holds the latest hand-downloaded exports: `krdict-<YYYY-MM-DD>.zip` (NIKL KRDict) and `kaikki-ko-<YYYY-MM-DD>.jsonl.gz`.
2. Confirm Cloudflare Pages project **`flashcards-packs`** (`https://flashcards-packs.pages.dev`) exists and repository variable `CLOUDFLARE_PAGES_PROJECT=flashcards-packs` is set.
3. Run **Actions → Publish Static Packs & Starter Decks** (`mode: full`, `base_url: https://flashcards-packs.pages.dev`) and verify `https://flashcards-packs.pages.dev/packs/packs.json` returns all 8 packs with `Access-Control-Allow-Origin: *`.
4. Set repository secret **`VITE_PACK_CATALOG_URL`** = `https://flashcards-packs.pages.dev/packs/packs.json` so release builds pass `scripts/check-release-env.mjs` and offer one-tap offline dictionaries.

---

## 3. Microsoft Partner Center & Entra ID

1. **Microsoft Store Publisher Identity (`#292`):** Once registered in Microsoft Partner Center, replace the placeholder publisher identity in [`apps/desktop/src-tauri/tauri.microsoftstore.conf.json`](../apps/desktop/src-tauri/tauri.microsoftstore.conf.json) with your real Partner Center `CN=...` publisher string and commit it to `main`.
2. **Entra Loopback Redirect URI (review N8):** In Azure Portal → Microsoft Entra ID → App Registrations → Authentication → **Mobile and desktop applications**, add `http://127.0.0.1` as a redirect URI (then switch `microsoft-loopback.ts` from `localhost` to `127.0.0.1` in a follow-up PR).
3. **Optional — Clear old Google Drive test folder:** If your personal Google Drive `appDataFolder` still holds pre-reset test decks, clear it before re-linking Cloud Sync on production devices.

---

## 4. Cut the First 1.0 Desktop & Mobile Releases

1. Bump root `package.json` to `1.0.0` (if not already), run `node scripts/check-versions.mjs`, and merge to `main`.
2. Push tag **`v1.0.0`** — this triggers both `release-desktop.yml` and `release-android.yml`:
   - **Windows Direct Download:** Review the draft GitHub Release (`Glossa_*_x64-setup.exe`, `.msi`, `latest.json`), run a quick install test on Windows, and click **Publish release**.
   - **Microsoft Store:** Download the `flashcards-microsoft-store-msi` workflow artifact and submit it (along with screenshots from `pnpm build && pnpm screenshots:store`) in Partner Center.
   - **Google Play:** Download the signed `app-release.aab` artifact from `release-android.yml` and upload to Google Play Console (Closed testing: 12 testers × 14 days; Data safety: no data collected/shared; target audience 13+; `unlock_full` non-consumable IAP).
   - **Apple App Store / TestFlight:** Once Apple Developer Program enrollment is active, open `apps/mobile/ios/App/App.xcworkspace` in Xcode, configure signing + `unlock_full` IAP + iCloud container, archive, and upload to TestFlight.

---

## 5. Approve Hosted Web Demo Wording & Merge `PR #335`

**Only after Step 4's Windows direct-download release is live and downloadable:**

1. Open **`PR #335`** (`held` — flips the hosted web PWA to limited demo mode with `VITE_ENABLE_LICENSE_GATE=true` and links visitors to the free desktop app and mobile stores).
2. Read and approve the demo-tier copy in the PR description (or adjust wording as desired).
3. Remove the `held` label and merge `PR #335`. `deploy-web.yml` (`environment: deploy`) will build and deploy the demo site automatically.

---

## 6. Minimal Real-Device QA Checklist (~30 min before Public Promotion)

Run on your Pixel 9 Pro, Galaxy Tab S10 Lite, Windows PC, and iPhone (once TestFlight is live):

- [ ] **Galaxy Tab S10 Lite 50k cold boot:** Re-measure boot & snapshot-save stall with the v8 packed snapshot (`docs/perf-boot-50k.md`).
- [ ] **Real OAuth & Cloud Sync:** Sign in with Google Drive, OneDrive, and Dropbox (and iCloud on iOS) on two devices; sync a card edit and review both ways; verify backup restore creates a fresh device ID without losing reviews.
- [ ] **IAP Licence Test (`unlock_full`):** Complete a Google Play licence-tester purchase & **Restore purchases** (and StoreKit sandbox purchase on iOS).
- [ ] **Daily Reminder After Reboot:** Enable Settings → Study → Daily study reminder, grant notification permission once, reboot the phone, and confirm the reminder fires.
- [ ] **Android Input & Navigation Polish:** Verify Gboard double-Enter in Typed mode submits once without rating the card, Android Back closes Study Filter and Import/Export panels (`#293`), and tablet bottom safe-area inset clears navigation with zero document scroll (`#294`).
- [ ] **Non-Technical Tester Audit (Phase 14 gate):** Walk 3–5 first-time testers through the short script in [`docs/onboarding-review.md`](./onboarding-review.md) and confirm first card in ≤ 3 taps / ≤ 30 s and second-device sync in ≤ 2 min with 1 sign-in.
