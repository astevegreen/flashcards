> **DRAFT — not legal advice — for owner approval; not published**
>
> Fill every `[OWNER: ...]` placeholder, have a lawyer review it, then publish it at a public URL
> (Google Play and the Microsoft Store both require one). Statements below are drawn from the code
> and docs as of 9 Dec 2026 (see "Basis" at the end); re-check them before each release.

# Privacy Policy — [OWNER: app name]

Effective date: [OWNER: date]

[OWNER: legal name] ("we", "us") makes [OWNER: app name] (the "app"), a flashcard app for studying
Korean, Japanese, Chinese and other languages. This policy explains what happens to your data. The
short version: the app works on your device, we run no accounts or servers that store your data, and
we collect nothing about you.

Contact: [OWNER: contact email] · Website: [OWNER: website]

## 1. What we collect

Nothing. We do not run user accounts, a database of users, analytics, advertising or crash-reporting
services, and the app does not send usage data to us. We cannot see your decks, cards, study history
or settings.

## 2. What stays on your device

Your decks, notes, cards, images and audio, your study history and scheduling data, your settings,
and any sign-in tokens or API keys you add are stored on your device: in the browser's IndexedDB on
the web and desktop versions, and in a local SQLite database on the Android, iOS and desktop apps.
The app works fully offline. Dictionary and stroke-order data packs are downloaded as static files
and used on the device; the download does not include anything about you.

## 3. Optional cloud connections you start yourself

The app can connect to your own cloud storage. Each connection is off until you choose it, and you
can use the app forever without any of them.

| Service                   | What the app can access                                                                                                                                                                                | Why                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Google Drive              | `drive.appdata`: a hidden app-only folder in your Drive. `drive.file`: only the files you pick or the app creates (Google Sheets and Docs you link as card sources, or other Drive files you pick).    | Sync your collection between your devices; read and write the sheets or documents you choose to link.                        |
| Microsoft OneDrive        | `Files.ReadWrite.AppFolder`: the app's own folder in your OneDrive. `Files.Read` (read-only), requested only if you open the file picker. `offline_access`: to renew the sign-in without asking again. | Sync between your devices; import a file you pick.                                                                           |
| Dropbox                   | `files.metadata.read`, `files.content.read`, `files.content.write`, inside the app's own Dropbox App Folder.                                                                                           | Sync between your devices; read files you link.                                                                              |
| iCloud Drive (iOS)        | The app's iCloud Drive container.                                                                                                                                                                      | Sync between your Apple devices. [OWNER: delete this row if iCloud ships in no first release.]                               |
| A local or network folder | The folder you pick.                                                                                                                                                                                   | Sync via a folder you manage (for example one that Dropbox or Google Drive for desktop mirrors), and import or backup files. |

Data sent to these services goes straight from your device to the provider, over HTTPS. It is stored
in your account with that provider, under that provider's terms and privacy policy, and we cannot
read it. The sync files hold your cards and study history in the app's own format (documented at
[OWNER: website]/docs).

### Sign-in and the token helper

Google and Microsoft sign-in on the web version needs a small server step that must use a secret
the app cannot hold. We run a stateless relay (a Cloudflare Worker, the "token helper") for that
step only:

- When you sign in, your browser sends it a one-time sign-in code; it adds our app's secret, forwards
  the request to Google or Microsoft, and returns the resulting tokens to your browser. When the
  access token expires, your browser sends it the refresh token to get a new one the same way.
- It has no database or storage and keeps no copy of codes or tokens. Its request logging is turned
  off in its configuration. It accepts requests only from the app's own web address, and limits how
  often one client can call it. Cloudflare, which hosts it, handles connection details such as your IP
  address while delivering the request, under [Cloudflare's privacy policy](https://www.cloudflare.com/privacypolicy/).
- It never sees your decks or files: it is used only for the sign-in and token-renewal calls.
- The Android, iOS and desktop apps sign in with Google or Microsoft directly and do not use it;
  Dropbox sign-in needs no helper at all. [OWNER: confirm per release, since the helper is
  contacted only by the web build for Google and Microsoft.]

Your sign-in tokens are stored only on your device (in secure storage where the platform provides it).

### Google API Services User Data Policy

[OWNER: app name]'s use and transfer to any other app of information received from Google APIs will
adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements. In particular:

- We use Google user data only to provide and improve the user-facing features you ask for: syncing
  your collection to your own Drive, and reading and writing the Google Sheets, Docs or Drive files
  you pick.
- We do not transfer Google user data to anyone, except as needed to provide those features (the data
  goes between your device and Google), to comply with law, or as part of a merger or sale with notice
  to you.
- We do not use or transfer Google user data for serving advertisements, including retargeting or
  interest-based advertising, and we do not sell it.
- Because we operate no servers that receive it, no person at [OWNER: legal name] can read your Google
  user data. [OWNER: keep this sentence only while it stays true.]

## 4. Text-to-speech and other services you configure

- **Device speech:** the app can use your device's built-in text-to-speech voices. That stays on the
  device.
- **Cloud voices (optional, your own key):** if you enter your own Google Cloud or Microsoft Azure
  text-to-speech key in Settings, the app sends the text to be spoken to that provider directly from
  your device, using your key and under your agreement with that provider. We never see the key or the
  text. Leave the key empty and nothing is sent.
- **Handwriting recognition:** on Android and iOS, handwriting is recognised on the device with
  Google ML Kit Digital Ink Recognition. Stroke data is processed on the device; the app downloads a
  language model once. [OWNER: confirm with Google's ML Kit terms at release; ML Kit may contact Google
  to download and update models.]
- **Links and shared decks:** if you open a link or import a deck from a web address, your device
  contacts that address.

## 5. Purchases

The app is free with one free deck; a one-time unlock removes that limit and enables cloud sync.

- **Google Play (Android):** the purchase is made through Google Play. Google handles payment and
  gives the app a record that the unlock is owned; we receive no payment details. Google's privacy
  policy applies to the purchase.
- **Microsoft Store (Windows):** the same, handled by Microsoft. [OWNER: confirm once the Store build
  is decided.]
- **Licence key (direct download):** you buy a key from [OWNER: payment provider]; the app checks it
  on the device against a built-in public key, with no network call. The provider processes payment
  and your contact details under its own policy and may give us your email address and order record
  to support you. [OWNER: confirm the provider and what it shares.]

## 6. Advertising, analytics, tracking

None. No ads, no advertising ID, no analytics or tracking SDKs, no profiling, no sale or sharing of
data.

## 7. Children

The app is a general-audience study tool and not designed to attract children under 13 (or the
age in your country). We collect no personal data from anyone, children included. A parent can use
it with a child without any account. [OWNER: decide the target age group for the store listings; it
must match the Play "Target audience" answers.]

## 8. Security

Connections to cloud providers use HTTPS. Imported decks are treated as untrusted content: raw HTML
is not rendered, links are restricted, and imported archives are checked for unsafe paths and size
limits. Data on your device is protected by your device's own security (screen lock, disk
encryption); the app does not add its own encryption of local study data. Keep your device and
cloud accounts secured.

## 9. Your choices, access and deletion

Because the data is yours and on your device or your own cloud account, you control it directly:

- **Access and export:** export your decks and history from the app (`.flashpkg`, CSV/TSV), or open
  your cloud folder.
- **Delete local data:** delete a deck in the app, clear the app's data, or uninstall the app (on the
  web, clear the site's data in your browser).
- **Delete cloud data:** in the app's Settings, disconnect the provider; then remove the app's folder
  in your own account: Google Drive (Settings > Manage apps > the app > Delete hidden app data),
  OneDrive or Dropbox (the app's folder under Apps), iCloud (Settings > iCloud > Manage storage).
- **Revoke access:** remove the app in your Google, Microsoft or Dropbox account's connected-apps
  settings.
- **Requests to us:** we hold no personal data about you, so there is nothing for us to delete or
  return. If you wrote to us (for example for support), email [OWNER: contact email] and we will
  delete that correspondence on request.

[OWNER: add region-specific rights wording (GDPR, UK GDPR, CCPA/CPRA) after legal review; because
no personal data is processed by us, most of it reduces to the statements above.]

## 10. Changes

If this policy changes we will post the new version at [OWNER: website]/privacy with a new effective
date. Material changes will also be announced in the app's release notes.

## 11. Contact

[OWNER: legal name], [OWNER: postal address, if required by the stores or your country]
[OWNER: contact email]

---

## Basis (for the owner; delete before publishing)

- No analytics or crash reporting: none in `apps/` or `packages/`; `docs/design_blueprint.md` §13
  "Zero tracking"; `docs/store-listing-and-sunset.md` §2.
- Google scopes: `packages/platform-web/src/auth/google-oauth-web.ts`,
  `packages/platform-capacitor/src/auth/native-google-auth.ts`,
  `packages/platform-tauri/src/auth/tauri-google-auth.ts` (`drive.appdata`, `drive.file`).
- Microsoft scopes: `packages/platform-web/src/auth/microsoft-oauth-web.ts`,
  `apps/token-helper/src/index.ts` allow-list; `docs/setup-microsoft.md`.
- Dropbox scopes: `packages/platform-web/src/sync/dropbox-transport.ts`; `docs/setup-dropbox.md`
  (no client secret, no helper).
- Token helper: `apps/token-helper/src/index.ts`, `wrangler.toml` (`observability` off, rate limiter),
  blueprint §12.3.
- TTS: `packages/platform-web/src/audio/device-speech.ts`, `tts-providers.ts` (Google Cloud TTS and
  Azure endpoints, user-supplied keys).
- Android manifest requests only `INTERNET` itself (the billing library may merge more at build time:
  check the merged manifest).
