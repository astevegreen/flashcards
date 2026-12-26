# Native shells: local build guide (Phase 8)

All three shells (PWA, Capacitor Android/iOS, Tauri desktop) ship the **identical**
`apps/web/dist` bundle. `apps/web/src/main.tsx` detects the runtime
(`window.Capacitor.isNativePlatform()` / `window.__TAURI_INTERNALS__`) and lazily imports
`apps/web/src/native-boot.ts`, which loads one of:

| Runtime   | Boot module                                    | Plugin adapters                                     |
| --------- | ---------------------------------------------- | --------------------------------------------------- |
| Capacitor | `@flash/platform-capacitor/native` (`boot.ts`) | `packages/platform-capacitor/src/native/plugins.ts` |
| Tauri     | `@flash/platform-tauri/native` (`boot.ts`)     | `packages/platform-tauri/src/native/plugins.ts`     |

Both build on `createWebPlatform()` through `composeNativePlatform()`
(`@flash/platform-web/native-support`). Native plugins replace storage, auth, files, the
picker bridge, handwriting and purchases. The browser services keep running inside the
WebView: Drive/Sheets REST clients (re-bound to the native token), packs, strokes,
dictionaries, media, TTS and the replay worker. The native code is split into separate lazy
chunks, so the PWA's initial study-screen JS stays the same size (`pnpm size`).

Build the web bundle first. Every native build copies it:

```powershell
pnpm install
pnpm --filter @flash/web build
```

Native-only settings are build-time `VITE_*` variables. They are listed in `.env.example`:
`VITE_PICKER_PAGE_URL`, `VITE_GOOGLE_IOS_CLIENT_ID`, `VITE_GOOGLE_DESKTOP_CLIENT_ID` and
`VITE_GOOGLE_DESKTOP_CLIENT_SECRET`. Before a release build, `pnpm release:check-env --target
web|android|desktop|desktop-store` fails and lists what is missing (`scripts/check-release-env.mjs`;
`--personal` for a build without the licence gate, `--env-file <path>` to read a file too). Normal
builds and CI don't run it.

### One version

The root `package.json` `version` is the app's only version; a release bumps it and regenerates the iOS `version.xcconfig` from it (below).

- **Tauri:** `apps/desktop/src-tauri/tauri.conf.json` sets `"version": "../../../package.json"`, so
  the bundle, installers and Windows file version read root. (The crate version in `Cargo.toml` is
  internal; nothing ships it.)
- **Android:** `apps/mobile/android/app/build.gradle` reads root for `versionName` and derives
  `versionCode = major * 1000000 + minor * 10000 + patch * 100 + 99`. It rises strictly with semver
  order while minor and patch stay at most 99 and major at most 2099 (`2099.99.99` gives
  2,099,999,999, under Play's 2,100,000,000 cap); 0.1.0 is 10099. The last two digits are 99 for a
  release, leaving 00–98 under each release for prereleases (`-rc.N` as `N`) should they ever be
  needed. Until then a prerelease, or any shape but `MAJOR.MINOR.PATCH`, fails the Gradle build. A
  Windows MSI also caps major and minor at 255.
- **iOS:** Xcode can't read JSON, so the App target reads `apps/mobile/ios/version.xcconfig`
  (Release is based on it; `debug.xcconfig` includes it): `MARKETING_VERSION` is the root version
  and `CURRENT_PROJECT_VERSION` (`CFBundleVersion`) is the Android `versionCode`. The file is
  generated and checked in: after a bump, run `node scripts/check-versions.mjs --write`. The
  project file must not set either key itself (Xcode's General tab writes them there, which would
  override the xcconfig).
- `pnpm release:check-versions` (`scripts/check-versions.mjs`, also run by `pnpm test`) fails when
  a shell stops following root (a stale `version.xcconfig` included) or root's version doesn't fit
  these limits.

## Android (Capacitor 9): Windows, macOS or Linux

The app supports Android 8.0 (API 26) and newer; it compiles and targets API 37 (AGP 9.4, Gradle
9.9). Prerequisites: Android Studio 2026.1.4 or newer, which bundles JDK 21 and the Android SDK
(Gradle installs SDK Platform 37 on the first build if it is missing).
Set `ANDROID_HOME` (for example `%LOCALAPPDATA%\Android\Sdk`) and put the bundled JBR on
`JAVA_HOME` if you build from the command line. Export `ANDROID_HOME` in the same shell that runs
`gradlew`; otherwise Gradle stops with "SDK location not found".

```powershell
pnpm --filter @flash/mobile exec cap sync android
```

```powershell
pnpm --filter @flash/mobile exec cap open android
```

Alternatively, build from the command line as in the steps below.

To put that build on a phone plugged in by USB (USB debugging on), from the repository root:

```powershell
pnpm --filter @flash/web build
```

```powershell
pnpm --filter @flash/mobile exec cap sync android
```

```powershell
apps/mobile/android/gradlew.bat -p apps/mobile/android assembleDebug
```

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

`install -r` replaces the app and keeps its data. It fails, and changes nothing, when the installed
app was signed with another key; only uninstalling gets past that, and uninstalling deletes the
app's data on the phone. `logcat` in place of `install -r …` (same `adb.exe`, which is not on
`PATH` by default) shows the app's console (`Capacitor/Console`) and the Google sign-in plugin
(`GoogleProvider`).

Android-specific wiring that is checked in:

- `android/app/src/main/AndroidManifest.xml` has a `VIEW` intent-filter for
  `flashcards://picker-callback`. `launchMode="singleTask"` delivers the callback to
  `App.addListener('appUrlOpen')`.
- A second `VIEW` intent-filter catches `flashcards://oauth` (both the OneDrive redirect
  `flashcards://oauth/microsoft` and the Dropbox redirect `flashcards://oauth/dropbox`). Sign-in
  runs in Chrome Custom Tabs, and `@capgo/capacitor-social-login` takes the redirect in
  `handleOnNewIntent`, checks `state` and redeems the code with its PKCE verifier. The picker's
  `appUrlOpen` listener matches scheme and host exactly, so it ignores this redirect. Both checks
  (`src/native/deep-links.ts`) are plain string comparisons, not `new URL(...)`: Android System
  WebViews older than Chromium 130 parse custom-scheme URLs differently (empty `host`).
  See [`setup-dropbox.md`](./setup-dropbox.md) for Dropbox App Folder scopes and redirect URIs
  (including Tauri's fixed loopback `http://127.0.0.1:53682`).
- `launchCustomTabs` hands the sign-in page to whichever browser handles it (Custom Tabs when the
  browser supports them, a normal browser tab otherwise). Only when the phone has no browser at all
  (`ActivityNotFoundException`) does the plugin fall back to its own in-app WebView
  (`OAuth2Provider.java` lines 537–545 and 886–899 in 8.7.13). That fallback still checks `state`
  and PKCE, but the user types their Microsoft password into an embedded view, which RFC 8252
  advises against. We accept it because the alternative on such a phone is no OneDrive at all.
- `android:fullBackupContent` (`res/xml/backup_rules.xml`, Android 6–11) and
  `android:dataExtractionRules` (`res/xml/data_extraction_rules.xml`, Android 12+) keep three
  SharedPreferences files out of Auto Backup and device transfer: `CapgoOAuth2ProviderPrefs` and
  `GOOGLE_LOGIN_F13oz0I_SHARED_PERF` (the sign-in plugin's plaintext tokens, which exist briefly
  before the app deletes them, plus the PKCE verifier during a sign-in) and
  `app.flashcards.securestorage` (Keystore ciphertext, useless without this phone's key). Everything
  else, the flashcards database included, is still backed up. The last exclusion is also how the app
  knows a restored database from its own (["A phone restored from a backup"](#a-phone-restored-from-a-backup)).
  Keep the two files in sync.
- `capacitor.config.ts` sets `SocialLogin.providers.facebook: false`. The plugin's `cap sync` hook
  then leaves the Facebook SDK out of the Android and iOS builds (it writes the plugin's own
  `gradle.properties`, `Package.swift` and podspec under `node_modules`, so build only after
  `cap sync`), and the merged Android manifest has no `com.facebook.*` activity, receiver or
  provider.
- `MainActivity.java` implements `ModifiedMainActivityForSocialLoginPlugin`, which
  `@capgo/capacitor-social-login` requires before it lets you request the Drive scopes.
- Google Sign-In uses Credential Manager. Register the app's SHA-1 (debug and release) on an
  **Android** OAuth client in the same GCP project as `VITE_GOOGLE_CLIENT_ID`. The Web client
  ID is used as the server client ID. A Play build needs two more; see Android release below.

## Android release

`apps/mobile/android/app/build.gradle` signs the release build only when it has all four signing
values, each from an environment variable or, failing that, from the gitignored
`apps/mobile/android/keystore.properties`:

| Environment variable        | `keystore.properties` key | Value                                                              |
| --------------------------- | ------------------------- | ------------------------------------------------------------------ |
| `ANDROID_KEYSTORE_PATH`     | `storeFile`               | the keystore file (absolute, or relative to `apps/mobile/android`) |
| `ANDROID_KEYSTORE_PASSWORD` | `storePassword`           | the keystore password                                              |
| `ANDROID_KEY_ALIAS`         | `keyAlias`                | the key's alias (`upload`)                                         |
| `ANDROID_KEY_PASSWORD`      | `keyPassword`             | the key's password (the keystore password, for a PKCS12 keystore)  |

Without them `bundleRelease` still succeeds and writes an **unsigned** AAB, which Play refuses but
which proves the build, but only with no `keystore.properties` at all: a `keystore.properties`
that leaves any of the four unset (and no variable fills it) fails the release build and names the
missing keys, so a half-filled file never gives a quietly unsigned upload. A keystore path that does
not exist fails the release build too. Debug builds ignore all of this. `*.jks`, `*.keystore`
and `keystore.properties` are gitignored; never commit them. `minifyEnabled` stays `false`.

### 1. Create the upload key (once, owner)

Play App Signing keeps the key that signs what users install; you sign each upload with your own
**upload key**. Create it outside the repository and back the file and its password up together (a
password manager). If it is lost, Play support can reset the upload key; the app signing key is
Google's and cannot be lost.

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\keys"
keytool -genkeypair -v -keystore "$env:USERPROFILE\keys\flashcards-upload.jks" -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

`keytool` asks for a password and your name and organisation. It writes a PKCS12 keystore, whose
key password is the keystore password. Its fingerprints (SHA-1 and SHA-256):

```powershell
keytool -list -v -keystore "$env:USERPROFILE\keys\flashcards-upload.jks" -alias upload
```

### 2. Sign locally

Copy `apps/mobile/android/keystore.properties.example` to `keystore.properties` beside it, fill it
in (forward slashes in `storeFile`), then from the repository root:

```powershell
pnpm build
pnpm --filter @flash/mobile exec cap sync android
apps/mobile/android/gradlew.bat -p apps/mobile/android bundleRelease
jarsigner -verify apps/mobile/android/app/build/outputs/bundle/release/app-release.aab
```

`jarsigner` prints `jar verified.` (its warnings about a self-signed certificate and no timestamp
are normal for an upload key). `versionName` and `versionCode` come from the root `package.json`
(One version above). The `VITE_*` settings come from `apps/web/.env.local`; run
`pnpm release:check-env --target android --env-file apps/web/.env.local` first.

### 3. Sign in CI

`.github/workflows/release-android.yml` builds the AAB on a `v*` tag (the tag must equal `v` plus
the root version, and `check-release-env --target android` must pass) or from **Run workflow**
(inputs `personal`: no licence gate; `skip_env_check`: a build-only test without settings). The AAB
is a run artifact (30 days); the workflow never uploads to Play. Repository secrets it reads:

- Signing: `ANDROID_UPLOAD_KEYSTORE_BASE64` (the keystore file, base64), `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. None set: an unsigned AAB and a notice in the job
  summary. Some but not all: the job fails.
- Build settings, as in `deploy-web.yml`: `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_API_KEY`,
  `VITE_PICKER_PAGE_URL`, `VITE_ENABLE_LICENSE_GATE`, `VITE_STORE_LICENSE_KEYS`,
  `VITE_LICENSE_PUBLIC_KEY`, and the optional `VITE_TOKEN_HELPER_URL`, `VITE_DROPBOX_APP_KEY`,
  `VITE_MS_CLIENT_ID`, `VITE_MS_TENANT`, `VITE_PACK_CATALOG_URL`, `VITE_STARTER_CATALOG_URL`.

Base64 the keystore and set the signing secrets (GitHub CLI, from the repository folder; each
password `gh` asks for is pasted, not echoed):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\keys\flashcards-upload.jks")) | gh secret set ANDROID_UPLOAD_KEYSTORE_BASE64
gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_ALIAS --body upload
gh secret set ANDROID_KEY_PASSWORD
```

```bash
base64 -w0 ~/keys/flashcards-upload.jks | gh secret set ANDROID_UPLOAD_KEYSTORE_BASE64   # macOS: base64 -i <file>
```

### 4. Play Console: App signing and Google sign-in

1. Create the app in Play Console with package `app.flashcards.localfirst` and keep **Play App
   Signing** on (the default: Google generates the app signing key).
2. Upload the first signed AAB (step 5). Play then shows both certificates under **Test and release
   → App integrity → App signing**: the **app signing key** and the **upload key**.
3. Native Google sign-in checks the certificate of the installed app, which on a Play install is
   Play's app signing key, not yours. In Google Cloud Console (the project of
   `VITE_GOOGLE_CLIENT_ID`) → **APIs & Services → Credentials**, add an **Android** OAuth client for
   package `app.flashcards.localfirst` with the **app signing key's SHA-1**, and another with the
   **upload key's SHA-1** (for builds you install yourself from this AAB or a release APK). An
   Android client holds one SHA-1, so each fingerprint (debug, upload, app signing) is its own
   client with the same package name. Without the app signing one, Google sign-in fails in every
   Play build while working in your own builds.

### 5. Closed testing

1. Fill in the store listing, content rating, data safety and target audience
   (`docs/store-listing-and-sunset.md`), and the app's privacy policy URL.
2. **Test and release → Testing → Closed testing**: create a track, add testers (an email list or a
   Google Group), upload the AAB from the workflow run, write release notes and roll it out.
   Testers join through the opt-in link.
3. A new personal developer account must run a closed test with enough opted-in testers for long
   enough (12 testers for 14 days when this was written) before it may apply for production; Play
   Console shows the current rule and the progress.
4. Each later upload needs a higher `versionCode`: bump the root `package.json` version, tag `v` plus
   that version, and upload the new run's AAB.

## iOS (Capacitor 9): macOS only

`apps/mobile/ios/` is generated and checked in. The app supports iOS 16 and newer. Capacitor 9
uses Swift Package Manager and builds Capacitor from `node_modules/@capacitor/ios`, so no
CocoaPods step is needed. `cap sync ios` links `CapApp-SPM/symlinks/capacitor-ios` (gitignored)
to that folder and points every plugin's `Package.swift` at the link, including the committed
`packages/capacitor-secure-storage/Package.swift`. Creating the link needs symlink rights, so on
Windows `cap sync ios` fails with `EPERM` unless Developer Mode is on. On a Mac with Xcode 27+:

```powershell
pnpm --filter @flash/mobile exec cap sync ios
```

```powershell
pnpm --filter @flash/mobile exec cap open ios
```

Before the first device build:

- Set your signing team in Xcode.
- Create an **iOS** OAuth client and build the web bundle with `VITE_GOOGLE_IOS_CLIENT_ID`.
- Add that client's reversed client ID as a second URL scheme in `ios/App/App/Info.plist`.
  `flashcards` is already registered for the picker callback.
- Add the In-App Purchase capability for StoreKit 2.
- For iCloud Drive sync, in the Apple Developer account enable **iCloud** for the
  `app.flashcards.localfirst` App ID and create the container `iCloud.app.flashcards.localfirst`.
  `ios/App/App/App.entitlements` already requests it (iCloud Documents), and Xcode's automatic
  signing picks it up once the App ID has it. Without it, "Use iCloud Drive" reports that iCloud
  Drive is off.

iCloud Drive sync is the app's own Swift plugin, `ios/App/App/ICloudDocumentsPlugin.swift`
(JS name `ICloudDocuments`), registered by `MainViewController.swift`, which `Main.storyboard`
uses in place of `CAPBridgeViewController`. It is not an npm package, so `cap sync` neither
adds nor removes it. Files live in the iCloud container outside `Documents/`, so they stay out
of the Files app:

- `listFiles` merges an `NSMetadataQuery` (sees files not downloaded to this device yet) with a
  local directory walk (sees files written moments ago, before iCloud indexes them).
- `readFile` starts the download when needed, waits up to 60 s, then reads under
  `NSFileCoordinator`.
- `writeFile` writes under `NSFileCoordinator`; `ifAbsent` is an exclusive create that fails
  with `ALREADY_EXISTS`. That check is per device: two devices creating the same file while
  offline both succeed, and iCloud keeps the later copy. Segments and snapshots have
  per-device paths and media files are named by content hash, so the one real race is two
  devices creating `manifest.json` for the first time while offline. Connect the first device
  and let it sync before connecting the second.

## Phone secure storage (Capacitor)

Sign-in secrets on Android and iOS live only in the Keychain or Keystore (§16 compliance
checklist). The store is the workspace plugin `packages/capacitor-secure-storage`
(`@flash/capacitor-secure-storage`, JS name `FlashSecureStorage`), a dependency of
`apps/mobile`, so `cap sync` wires it into Gradle and `CapApp-SPM` like any npm plugin:

- **iOS:** one generic-password Keychain item per key, service `<bundle id>.secure-storage`,
  `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, not synchronized to iCloud Keychain. Such
  items are not carried to another device when a backup is restored there, while the app database
  is. The Keychain cannot tell a vanished item from one never stored, so every stored secret also
  leaves a plain SQLite KV marker `secure_stored_v1:<key>` (the key name, never the value;
  `trackStoredSecrets` in `src/secure/secure-loss-tracking.ts`). A secret that is missing while its
  marker is there was lost: the marker is cleared and the app shows the same one-time "sign in
  again" notice as Android (`secure_keys_lost_v1`). Deleting a secret clears its marker first, and
  the fresh-install wipe below runs on an empty database with no markers, so neither is reported.
  Secrets stored before the markers existed get one on their next read.
- **Android:** AES-256-GCM with a key generated in `AndroidKeyStore`
  (`app.flashcards.securestorage.aes.v1`). Only ciphertext goes to the app-private SharedPreferences
  file `app.flashcards.securestorage` (excluded from backups). A value that cannot be decrypted is
  deleted, and the user signs in again. If the Keystore key itself becomes unusable (some devices
  invalidate keys after an OS update: `UnrecoverableKeyException` or `InvalidKeyException`), the
  plugin deletes the key and every stored value, `get` returns `null`, and the next `set` creates a
  new key, so signing in again always works. Either case sets the plain SQLite flag
  `secure_keys_lost_v1`, and the app explains once why the user has to sign in again.
- **Web:** the plugin rejects every call. There is no insecure fallback.

What is kept there (`packages/platform-capacitor/src/secure/`):

| Secret                                        | Before                                           | Now                                                |
| --------------------------------------------- | ------------------------------------------------ | -------------------------------------------------- |
| OneDrive refresh token                        | Sign-in plugin: UserDefaults / SharedPreferences | Secure store, key `microsoft_refresh_token_v1`     |
| OneDrive access token + scopes (session)      | SQLite KV `onedrive_native_session_v1`           | Secure store, key `kv.onedrive_native_session_v1`  |
| Google access token (session)                 | SQLite KV `capacitor_google_session_v1`          | Secure store, key `kv.capacitor_google_session_v1` |
| Bring-your-own cloud TTS API key (TTS config) | SQLite KV `tts_config_v1`                        | Secure store, key `kv.tts_config_v1`               |

`createSecureKvRouting` wraps the SQLite `Storage`, so the auth classes keep calling
`getKv` / `setKv` and never notice. "Reset Local Device Data" (`clearAll`) deletes the secrets too.
Decrypted values are cached in memory for the session, so a token read costs one Keychain or
Keystore call per launch. A unit test checks that `SECURE_KV_KEYS` uses the adapters' own key
constants and that signing in to Google and OneDrive writes no KV row to SQLite, so renaming a key
cannot quietly send a secret back to SQLite.

What `@capgo/capacitor-social-login` 8.7.13 persists by itself, and what the app does about it:

- **Microsoft (generic `oauth2` provider).** After every login or refresh it writes access, refresh
  and ID tokens in plaintext: Android `OAuth2Provider.java` `persistTokens()` (line 1446, called
  from `completeLogin()` at line 1371) into SharedPreferences `CapgoOAuth2ProviderPrefs`, key
  `OAuth2Tokens_<providerId>` (lines 39–40); iOS `OAuth2Provider.swift` `persistTokens()` (line 752,
  called from `completeLogin()` at line 689) into `UserDefaults.standard`, key
  `CapgoOAuth2ProviderTokens_<providerId>` (line 75). There is no option to turn this off. So the
  app copies the refresh token to the secure store right after sign-in and calls
  `SocialLogin.logout` (no `logoutUrl` is configured, so it only deletes the stored tokens).
  Refreshes skip the plugin and post to the token endpoint with `CapacitorHttp`. During a Custom
  Tabs sign-in the plugin also keeps `state` and the PKCE verifier in the same file until the
  redirect arrives (lines 902–929). That is a one-time, unredeemed value, not a token.
- **Google on Android.** `GoogleProvider.java` `persistState()` (line 622, called from
  `resolveOnlineLogin()` at line 295) writes the ID token and access token (no refresh token) to
  SharedPreferences `GOOGLE_LOGIN_F13oz0I_SHARED_PERF` (lines 68–69). The app deletes that entry
  after every sign-in (`afterLogin` in `createGoogleSignIn`, `src/auth/google-social-login.ts`;
  the hook comes from `googleSignInCleanup`) and at launch, through
  `FlashSecureStorage.removeLegacyPreference`. That native method only deletes the plugin's own
  token entries (Android: `CapgoOAuth2ProviderPrefs` / `OAuth2Tokens_*` and
  `GOOGLE_LOGIN_F13oz0I_SHARED_PERF` / `GOOGLE_LOGIN_GOOGLE_DATA_*`; iOS:
  `CapgoOAuth2ProviderTokens_*`) and rejects any other file or key. Nothing reads it back: a token refresh is a silent
  sign-in through Credential Manager, and the long-lived credential stays with Google Play
  services. Calling `SocialLogin.logout` instead would clear Credential Manager state and break
  silent sign-in.
- **Google on iOS.** `GoogleProvider.swift` does not touch UserDefaults. The GoogleSignIn SDK
  keeps its session, including the refresh token, in the Keychain. The plugin returns that refresh
  token to JavaScript (`createOnlineLoginResponse()`, line 234), but the app ignores it.

At launch (`native/boot.ts`):

1. On a fresh database (first launch after install) the app deletes leftover secrets, because iOS
   keeps Keychain items when an app is deleted. Otherwise it moves any secret KV row an older build
   left in SQLite into the secure store and deletes the row. This sweep runs once per database (the
   plain SQLite flag `secure_kv_migrated_v1`); a row that turns up later, for example after a
   downgrade, is moved the first time it is read.
2. In the background it deletes the Google copy on Android. If OneDrive is connected, it starts the
   OneDrive bridge, which moves a refresh token still held by the plugin into the secure store
   (the secure copy wins if both exist) and then deletes the plugin's copy. If OneDrive is not
   connected, it deletes the plugin's Microsoft copy directly. A failed delete is logged and never
   blocks OneDrive; the next launch tries again.

The key names of the plugin's plaintext entries are internal to the plugin; 8.7.x and 9.0.2 use the same names
(checked 13 Dec 2026). Check them again
when upgrading `@capgo/capacitor-social-login` (`SOCIAL_LOGIN_GOOGLE_ANDROID_COPY` and
`socialLoginOAuth2Copy` in `src/secure/secure-store.ts`). The Microsoft migration itself uses only
the plugin's public API.

### A phone restored from a backup

The app database is in the phone's backup; the secure store is not. Two phones that write under one
device ID lose each other's reviews, because a device skips an event whose `(device, seq)` it has
already pulled. So the app keeps a random install ID (`install_id_v1`, no secret) in both places and
compares them at launch, before anything reads the device ID (`src/secure/install-identity.ts`).

When the database has one and the secure store has another or none, the database is a copy. It gets a
new device ID in one transaction: the old ID becomes a remote device, read on from the last event it
had pushed, and all its events are written again under the new ID (`moveToNewDevice` in
`@flash/core/sync`). Replay folds the two copies of an event once.

- It is the whole log, not only the events still to push, because a device pushes only its own
  events: after a later switch to another sync store, nobody else might push that history. The price
  is one more copy of the phone's own events per restore: uploaded once, then downloaded and kept by
  every other device too.
- A lost Android Keystore key looks the same and also gives the phone a new device ID. Nothing is
  lost; Settings lists one more device. The install ID is the first secret read at launch, so the
  "sign in again" notice can now also show to someone who had never signed in.
- If the secure store or the database can't be written, the app opens under the old ID, logs a
  warning and tries again at the next launch. What is written or synced in that one session can still
  collide with the other phone, as it always did before this check.
- Not detected: a backup taken before the first launch of a build with this check, and an encrypted
  iOS backup restored onto the same iPhone, which brings its Keychain items back.

## Native build CI

`.github/workflows/native.yml` compiles both phone shells on GitHub's runners. Since December 2026
the owner's Windows PC also has JDK 21 and the Android SDK, so Android builds and installs locally
too (see Android above); no machine here has Xcode, so iOS builds only in CI:

- **Android** (`ubuntu-latest`, JDK 21): builds the web bundle, runs `cap sync android`, then
  `gradlew assembleDebug`. The debug APK is kept as a run artifact for 7 days.
- **iOS** (`macos-latest`, latest stable Xcode): `cap sync ios`, then `xcodebuild` for the iOS
  Simulator with code signing off, so no Apple account or certificate is needed.
- Both jobs fail if `cap sync` changes a checked-in file (`capacitor.settings.gradle`,
  `CapApp-SPM/Package.swift`, …). After adding or upgrading a Capacitor plugin, run `cap sync`
  locally and commit what it changes.

It runs on pull requests and pushes to `main` that touch `apps/mobile/`,
`packages/capacitor-secure-storage/` or `pnpm-lock.yaml`, weekly on Monday (to catch runner image
changes), and on demand from the Actions tab (**Run workflow**). On a pull request it is part of CI's
required `verify` check, so a Capacitor or Gradle update can't merge until both shells build. It
proves that the native code compiles and links, and that the iOS app carries its privacy manifests.
It does not run it: the Keychain/Keystore round trip, the OneDrive redirect and the rest of `docs/follow-ups.md` "Real-Device, Store & External-Service Verification" still need a device.

## Desktop (Tauri 2): Windows, macOS or Linux

Prerequisites:

- Rust stable (`rustup`, 1.85 or later).
- Windows: Visual Studio Build Tools with the "Desktop development with C++" workload, and
  WebView2 (preinstalled on Windows 11).
- macOS: Xcode Command Line Tools.
- Linux: the WebKitGTK 4.1 development packages listed in the Tauri prerequisites guide.

```powershell
pnpm --filter @flash/desktop build
```

This runs `tauri build`: it builds `apps/web` (`beforeBuildCommand`), compiles
`apps/desktop/src-tauri` in release mode and writes installers to
`apps/desktop/src-tauri/target/release/bundle/` (MSI and NSIS on Windows). For a quicker
unbundled debug binary, run `pnpm --filter @flash/desktop build:debug`. For hot reload
against the Vite dev server, run `pnpm --filter @flash/desktop dev`.

The root `pnpm build` skips `@flash/desktop` so that CI does not need Rust.

Rust plugins registered in `src-tauri/src/lib.rs`, with their permissions in
`src-tauri/capabilities/default.json`:

| Plugin                                       | Used for                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| `tauri-plugin-sql` (sqlite)                  | `TauriSqliteStorage` (`sqlite:flashcards.db` in the app config dir)    |
| `tauri-plugin-fs` (`watch`)                  | `TauriFsBridge`: linked folders, `Inbox/` watcher, local-folder sync   |
| `tauri-plugin-persisted-scope`               | Keeps user-picked folders in the fs scope across restarts              |
| `tauri-plugin-dialog`                        | Folder, file-open and save dialogs                                     |
| `tauri-plugin-deep-link` + `single-instance` | `flashcards://picker-callback` from the system browser                 |
| `tauri-plugin-opener`                        | Opens the Google consent page and `picker.html` in the system browser  |
| `tauri-plugin-oauth`                         | Loopback `127.0.0.1` redirect server for Google OAuth (PKCE, RFC 8252) |
| `tauri-plugin-http`                          | Token exchange from Rust (avoids WebView CORS)                         |
| `keyring` crate (app commands)               | `secure_store_*` commands in `src/secure_store.rs`: OS keychain        |
| `objc2-foundation` (app commands, macOS)     | `icloud_*` commands in `src/icloud.rs`: iCloud Drive sync              |
| `plist` crate (app commands)                 | `src/icloud.rs`: real file size from `.<name>.icloud` placeholders     |
| `tauri-plugin-updater` (release builds only) | In-app updates from GitHub Releases (see "Desktop release" below)      |
| `tauri-plugin-process`                       | Relaunch after an update installs (macOS, Linux)                       |

Google OAuth on desktop needs a **Desktop app** client
(`VITE_GOOGLE_DESKTOP_CLIENT_ID` / `_SECRET`).

The Google refresh token is kept in the OS keychain (Windows Credential Manager, macOS
Keychain, Linux Secret Service) under service `app.flashcards.localfirst`, account
`google-refresh-token`. The Rust commands only accept that account name. On first start after
the upgrade, a token left in the old `oauth_refresh_tokens` SQLite table is moved to the
keychain and the table is dropped. When no keychain is available (Linux without GNOME Keyring,
KWallet or another Secret Service), the token stays in SQLite and Settings shows a warning that
it is not in a secure store. Linux builds need the D-Bus development package (`libdbus-1-dev`).
`cargo test -- --ignored` in `src-tauri` round-trips a value through the real keychain.

### macOS iCloud Drive sync

The macOS app syncs through the **same iCloud container and file layout as the iOS app**
(`iCloud.app.flashcards.localfirst`, sync files at `<container>/<sync path>`, outside
`Documents/`), so an iPhone, an iPad and a Mac on the same Apple ID share one collection.

- Native side: `src-tauri/src/icloud.rs`, five app commands (`icloud_supported`,
  `icloud_available`, `icloud_list_files`, `icloud_read_file`, `icloud_write_file`).
  `icloud_supported` is true only when the running build is signed with the iCloud entitlement
  (`com.apple.developer.ubiquity-container-identifiers`, read from the code signature with
  `SecTaskCopyValueForEntitlement`; no iCloud call). On such a Mac the other commands find the
  container with `NSFileManager` (`objc2-foundation`), start downloads of files that are only in
  iCloud and wait up to 60 s for them, like the iOS plugin. On unsigned Mac builds, Windows and
  Linux `icloud_supported` and `icloud_available` are false.
  File bytes cross the IPC bridge raw, not as JSON arrays.
- TypeScript side: `createTauriICloudDocumentPlugin` (`packages/platform-tauri/src/sync/`) adapts
  the commands to the existing `ICloudDocumentPlugin` interface, and `ICloudDriveSyncTransport`
  from `@flash/platform-capacitor` does the rest, so path checks and error codes match iOS.
- Default: on an entitled Mac build (`icloud_supported`) iCloud Drive is always offered, and each
  connect checks that it is available, like iOS, so a Mac that already syncs with iCloud keeps
  syncing even if iCloud was slow or off at launch. At launch `bootTauriPlatform` also asks
  `icloud_available` (at most 2 s, alongside the database open). That answer only picks the
  **Sync my devices** default: iCloud Drive when it is true, otherwise Google Drive, with iCloud
  Drive listed as an alternative. Only when iCloud answered in time that it is off (not when the
  probe timed out) does the Sync my devices chooser add a one-line hint to turn on iCloud Drive in
  System Settings. Settings itself shows no standing hint.
- Unsigned Mac builds (all of them today), Windows and Linux never offer iCloud: no **Use iCloud
  Drive** button and no iCloud option in Sync my devices, so the "sign in to iCloud" error an
  unentitled build would always hit cannot appear. Google Drive is the default there.

**Signing waits on an Apple Developer account.** The owner has none yet, so every Mac build is
unsigned, `Flashcards.entitlements` is not wired into `tauri.conf.json`, and iCloud stays hidden on
the Mac. Nothing in the code has to change when the account exists: sign with the entitlements
below and `icloud_supported` turns iCloud Drive on by itself.

Differences from the iOS plugin, all untested on a Mac:

- Listing walks the container folder instead of running an `NSMetadataQuery`. macOS keeps the
  metadata of the whole iCloud Drive tree on disk, so files not downloaded yet still show up
  (as `.<name>.icloud` placeholders on older macOS, as dataless files on newer). A placeholder's
  size is read from its property list (`NSURLFileSizeKey`), or 0 when that fails; its modification
  time is the placeholder's own, so it is only approximate until the file is downloaded.
- Reads and writes use plain file I/O, not `NSFileCoordinator`. Overwrites go to a temp file in the
  hidden .flashcards-tmp/ folder at the container root (outside every sync prefix, so neither app
  lists it) and are renamed into place. Temp files a crash left there (named `<pid>-<nanos>.tmp`,
  more than an hour old) are deleted at the next listing. `ifAbsent` writes are an exclusive create (`create_new`) and
  also fail when only another device's placeholder is present. The `manifest.json` first-connect
  race described in the iOS section applies here too.

What the owner has to do in the Apple Developer account before iCloud works on a Mac (none of it
is needed for the unsigned CI build, and none of it has been tried):

1. **App ID.** Register a macOS App ID for `app.flashcards.localfirst` (the Tauri `identifier`)
   in the same team as the iOS app, and enable **iCloud** (with CloudKit/iCloud Documents) on it.
2. **Container.** Assign the existing container `iCloud.app.flashcards.localfirst` (the one the iOS
   App ID uses) to the macOS App ID. Sharing the container is what shares the collection; it only
   works within one team.
3. **Certificate and profile.** Create a **Developer ID Application** certificate (or a Mac App
   Store one) and a macOS provisioning profile for that App ID that includes iCloud. iCloud is a
   restricted entitlement: macOS kills an app signed with it at launch unless the profile is
   embedded.
4. **Entitlements.** `src-tauri/macos/Flashcards.entitlements` holds the iCloud keys. Replace
   `TEAMID` with the team ID. For a Mac App Store build, drop
   `com.apple.developer.icloud-container-environment` (it is for Developer ID builds) and add the
   App Sandbox keys the store requires.
5. **Wire it into `tauri.conf.json`** (left out on purpose, so unsigned and local builds keep
   launching):

   ```json
   "bundle": {
     "macOS": {
       "signingIdentity": "Developer ID Application: <Name> (<TEAMID>)",
       "entitlements": "macos/Flashcards.entitlements",
       "files": { "embedded.provisionprofile": "macos/embedded.provisionprofile" }
     }
   }
   ```

   Put the downloaded profile at `src-tauri/macos/embedded.provisionprofile` (keep it out of git
   if the repository is public), then run `pnpm --filter @flash/desktop build` on a Mac. Notarize
   the Developer ID build (`APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` environment variables for
   `tauri build`) before handing it to anyone else.

6. **Check on a Mac** signed in to iCloud with iCloud Drive on: Settings shows **Use iCloud Drive**,
   Sync my devices defaults to iCloud Drive, and a deck studied on the iPhone appears on the Mac
   after a sync (and the other way round). With iCloud Drive turned off before launch, iCloud
   Drive is still listed in the Sync my devices chooser, with the System Settings hint, and Google
   Drive is the default.

`.github/workflows/desktop.yml` compiles the macOS app on every pull request that touches
`apps/desktop/`, `packages/platform-tauri/` or `pnpm-lock.yaml`: an unsigned
`tauri build --debug --no-bundle` on `macos-latest` with warnings as errors, then `cargo test` (the
iCloud file-layout tests also run on Windows and Linux against a temp folder). A second job runs
`cargo test` on Windows. Both are part of CI's required `verify` check, so a Rust or Tauri update
can't merge until they pass. It does not sign, notarize or talk to iCloud.

## Desktop release

> **Free desktop policy (owner, 13 Dec 2026):** Both Windows channels (direct installer and Microsoft Store) ship **free and unlocked** (`VITE_ENABLE_LICENSE_GATE` unset/false; no licence keys or Store IAP). `.github/workflows/release-desktop.yml` passes none of the licence settings, and `scripts/check-release-env.mjs` fails a desktop build whose gate is on.

`.github/workflows/release-desktop.yml` builds the Windows app on a `v*` tag (it must equal
`v` + the root `package.json` version) or by hand from the Actions tab (**Run workflow**; tick
_skip_env_check_ for a test build without the sign-in settings). Two jobs:

- **`direct`, the direct-download build:** runs `scripts/check-release-env.mjs --target desktop`,
  bundles NSIS (`Flashcards_<version>_x64-setup.exe`) and MSI, and uploads both, their updater
  signatures and `latest.json` to a **draft** GitHub Release named for the tag
  (`tauri-apps/tauri-action`).
  Nothing is published: open the draft under Releases, check it, and publish it. Only then does
  `releases/latest/download/latest.json` serve it, so installed apps see the update.
- **`store`, the Microsoft Store build:** `--target desktop-store` env check, then
  `tauri build --bundles msi --config src-tauri/tauri.microsoftstore.conf.json`: MSI only, the
  WebView2 offline installer bundled (`webviewInstallMode: offlineInstaller`, which the Store
  requires), no updater artifacts. The MSI is a workflow artifact only.

`scripts/desktop-release-config.mjs` writes the extra `--config` each job merges: the updater and
the code signing, each only when its settings exist. Without any of them the build still runs,
unsigned and without in-app updates.

### In-app updater

The direct-download build checks GitHub Releases once after each launch and, when a newer version
is out, shows a small banner with **Install and restart** (`apps/web/src/desktop-update.tsx`, a
lazy chunk loaded only in the Tauri shell). The committed `tauri.conf.json` has no updater section:
a build gets one only from the release config, so dev builds, CI builds, the Store build and any
build without the key never register the updater plugin and never check.

1. Generate the key pair once, on your own machine, outside the repo:

   ```powershell
   pnpm --filter @flash/desktop exec tauri signer generate -w $HOME\.tauri\flashcards-updater.key
   ```

   It asks for a password and writes `flashcards-updater.key` (private) and
   `flashcards-updater.key.pub` (public). Keep both and the password safe: losing them means
   installed apps can never update again (a new key needs a manual reinstall).

2. Repository **variable** `TAURI_UPDATER_PUBKEY`: the contents of the `.pub` file. It is
   public; the app embeds it to verify each update.
3. Repository **secrets** `TAURI_SIGNING_PRIVATE_KEY` (the private key file's contents) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

With only half of the pair set, the build skips the updater and says so in the log. The endpoint
is this repository's `https://github.com/<owner>/<repo>/releases/latest/download/latest.json`,
taken from the workflow, so it follows a rename. Release assets must be publicly downloadable for
this to work: keep the repository (or at least its releases) public.

### Code signing (Windows)

Unsigned installers work, but SmartScreen warns on each download. The workflow signs when one of
these is set up (Azure wins if both are):

- **Azure Artifact Signing** (formerly Trusted Signing; the cheaper option, identity-validated
  certificate managed by Azure): secrets `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`,
  `AZURE_CLIENT_SECRET` (an App Registration given the certificate profile signer role on
  the signing account), and variables `AZURE_SIGNING_ENDPOINT` (e.g. `https://eus.codesigning.azure.net`),
  `AZURE_SIGNING_ACCOUNT` and `AZURE_SIGNING_CERT_PROFILE`. The job installs
  `artifact-signing-cli` and Tauri signs through `bundle.windows.signCommand`. Half a setup stops
  the build rather than ship unsigned.
- **A PFX certificate** (OV or EV code-signing certificate from a CA): secrets
  `WINDOWS_CERTIFICATE_PFX_BASE64` (the `.pfx` file, base64:
  `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx'))`) and
  `WINDOWS_CERTIFICATE_PASSWORD`. The job imports it into the runner's certificate store and Tauri
  signs with signtool by `certificateThumbprint` (SHA-256, DigiCert timestamp).

### Microsoft Store

The Store takes a Win32 app as an MSI or EXE installer that Partner Center downloads from an https
URL you give it (it is not uploaded), and the installer must be code-signed by a CA in the
Microsoft Trusted Root Program (either option above). To submit:

1. Run the workflow and download the `flashcards-microsoft-store-msi` artifact.
2. Host the MSI at a stable, versioned https URL (for example as an asset of the published
   GitHub Release), then create the app in Partner Center as an **MSI or EXE app** and give it
   that URL, with the silent-install switches Partner Center suggests for MSI.
3. The Store updates this build itself: it has no in-app updater.

The Store lists the installer's publisher; `bundle.publisher` is unset, so Tauri derives it from
the identifier. Set it to the Partner Center publisher display name before the first submission.

### Building a release locally

```powershell
pnpm --filter @flash/desktop exec tauri signer generate -w <scratch>\updater.key   # throwaway pair
$env:TAURI_UPDATER_PUBKEY = Get-Content <scratch>\updater.key.pub -Raw
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content <scratch>\updater.key -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '<its password>'
$env:UPDATER_ENDPOINT = 'https://github.com/<owner>/<repo>/releases/latest/download/latest.json'
node scripts/desktop-release-config.mjs --variant direct --out apps/desktop/src-tauri/release.conf.json
pnpm --filter @flash/desktop exec tauri build --bundles nsis,msi --config src-tauri/release.conf.json
```

`--out` must be a `.json` file inside the repository (or the runner's `RUNNER_TEMP`);
`apps/desktop/src-tauri/release.conf.json` is gitignored.

The installers land in `apps/desktop/src-tauri/target/release/bundle/{nsis,msi}/`. For the Store
variant: `pnpm --filter @flash/desktop exec tauri build --bundles msi --config src-tauri/tauri.microsoftstore.conf.json`.
Never commit a key.

## Interfaces still waiting on a native plugin

| Interface               | Status                                                                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MlKitDigitalInkPlugin` | **Wired** to `@capacitor-mlkit/digital-ink-recognition` (Capawesome). `zh-Hans`/`zh-Hant` map to ML Kit `zh-Hani-CN`/`zh-Hani-TW`. The web stroke matcher is the fallback.                                       |
| `StoreBillingPlugin`    | **Wired** to `@capgo/native-purchases` (StoreKit 2 / Play Billing 7, non-consumable `INAPP`).                                                                                                                    |
| `ICloudDocumentPlugin`  | **Wired** to the local Swift plugin `ios/App/App/ICloudDocumentsPlugin.swift` on iOS (see the iOS section), and to the Rust commands in `src-tauri/src/icloud.rs` on macOS (see macOS iCloud Drive sync).        |
| Desktop refresh token   | **Done.** Kept in the OS keychain (see the Desktop section).                                                                                                                                                     |
| Phone sign-in tokens    | **Done.** Kept in the Keychain / Keystore by `@flash/capacitor-secure-storage` (see Phone secure storage). Compiles on Android and iOS in `native.yml` (first green run 2026-11-23); not yet tested on a device. |
