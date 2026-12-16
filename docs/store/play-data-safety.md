> **DRAFT — not legal advice — for owner approval; not published**
>
> Answers for the Google Play Console "Data safety" form, with the reasoning from the code. Re-check
> each answer against the release build before submitting; Google compares the form with what the app
> does. Form wording follows the Console as known at 9 Dec 2026 and may have moved.

# Play Console: Data safety — [OWNER: app name] (`app.flashcards.localfirst`)

## Summary of the position

The app has no developer backend, no accounts, no analytics, no ads and no crash reporting. Data the
user creates stays on the device or goes, on the user's own action, to the user's own Google Drive,
OneDrive, Dropbox or a local folder. Google's form asks whether data leaves the device to the developer
or to third parties. The developer receives nothing. The one point to decide is whether the optional
cloud-sync connections count as "sharing" (answers below take the least-committal reading, see
"Decisions" at the end).

## Section 1: Data collection and security

| Form question                                                         | Answer                                                       | Reasoning                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Does your app collect or share any of the required user data types?   | **No** [OWNER: see decision 1]                               | Nothing is sent to the developer. Study data goes only to storage the user connects. Google's definition of "collect" is data transmitted off the device to you or a third party you use; the optional Drive/OneDrive/Dropbox sync is initiated by the user to their own account, which Google's guidance treats as the user's own storage (see decision 1). |
| Is all of the user data collected by your app encrypted in transit?   | **Yes** (shown if any data is declared)                      | Every network call is HTTPS: sign-in endpoints, Drive, Graph, Dropbox, pack downloads, optional TTS. `connect-src https:` in the CSP; no cleartext allowed in the shell. [OWNER: confirm Android `usesCleartextTraffic` is not set to true in the merged manifest.]                                                                                          |
| Do you provide a way for users to request that their data be deleted? | **Not applicable** if no data is declared; otherwise **Yes** | No developer-held data exists. The user deletes decks in the app, clears app data or uninstalls, and removes the app folder in their own cloud account (see the privacy policy section 9). If the Console requires an answer, point to the privacy-policy deletion section and say no data is held by the developer.                                         |

## Section 2: Data types (what to tick if the Console requires a declaration)

Answer **no data collected** for every category. The reasoning for the ones a reviewer is most likely
to question:

| Category                                                          | Collected? | Reasoning                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Personal info (name, email…)                                      | No         | No account or profile. Google/Microsoft/Dropbox sign-in returns tokens to the device only; the app does not read or store the user's name or email. [OWNER: confirm the sync UI shows no account email from a stored profile.]             |
| Financial info                                                    | No         | Purchases are processed by Google Play. The app gets only the entitlement. No card data.                                                                                                                                                   |
| Health and fitness, Messages                                      | No         | Not present.                                                                                                                                                                                                                               |
| Photos and videos                                                 | No         | Card images the user picks are stored on the device (and in their sync folder). Not sent to the developer.                                                                                                                                 |
| Audio files                                                       | No         | Audio on cards stays on the device. Optional cloud text-to-speech sends the text, not recordings. The app does not record audio and requests no microphone permission.                                                                     |
| Files and docs                                                    | No         | User-picked Sheets/Docs/Drive files are read on the device through the Drive API (`drive.file`) into the app's local database.                                                                                                             |
| Calendar, Contacts                                                | No         | Not accessed.                                                                                                                                                                                                                              |
| App activity (interactions, in-app search history, other content) | No         | Study history lives in the local database and the user's own sync folder; the developer receives no events.                                                                                                                                |
| Web browsing                                                      | No         | Not collected.                                                                                                                                                                                                                             |
| App info and performance (crash logs, diagnostics)                | No         | No crash reporter, no analytics SDK (`docs/design_blueprint.md` §13). [OWNER: check the final release for any SDK that adds Play Services diagnostics; the Play Console's own Android vitals data is collected by Google, not by the app.] |
| Device or other IDs                                               | No         | No advertising ID, no device ID read. [OWNER: confirm the Play Billing library adds no ID collection beyond what Google declares for itself.]                                                                                              |
| Location                                                          | No         | Not requested.                                                                                                                                                                                                                             |

## Section 3: Data sharing

Answer **no** for sharing. The app sends data to third parties only at the user's direct request, to the
service the user chose, in order to give the feature the user asked for (user-initiated, "on behalf of
the user"). For the record, those flows are:

| Flow                           | Destination                           | Data                                         | Trigger and notes                                                                           |
| ------------------------------ | ------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Google Drive sync, Sheets/Docs | Google (user's account)               | Collection data, linked sheet/doc content    | User signs in and turns on sync or links a file. Scopes `drive.appdata`, `drive.file`.      |
| OneDrive / Dropbox sync        | Microsoft / Dropbox (user's account)  | Collection data                              | User signs in. App-folder scopes.                                                           |
| Cloud text-to-speech           | The provider whose key the user typed | The text to speak                            | Only if the user enters their own key.                                                      |
| Handwriting recognition        | On device (ML Kit)                    | Strokes (processed on the device)            | Model download only. [OWNER: check Google's ML Kit data-safety disclosure for Digital Ink.] |
| Purchase                       | Google Play                           | Handled by Google                            | Standard Play Billing.                                                                      |
| Token helper (web build only)  | Our Cloudflare Worker                 | OAuth code or refresh token, in transit only | Not used by the Android app, which signs in with Google directly; see the privacy policy.   |

## Section 4: Other Play Console declarations

| Item                                     | Answer                                                                                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Privacy policy URL                       | [OWNER: URL of the published `docs/legal/privacy-policy.md` page]                                                             |
| Ads                                      | "No, my app does not contain ads"                                                                                             |
| App access (login required)              | "All functionality is available without special access": no login wall; sync sign-in is optional.                             |
| Target audience                          | [OWNER: decision 2] Recommendation: 13+ (or 18+ off, "not for children") to avoid the Families policy. Not designed for kids. |
| News app / government / health / finance | No to all.                                                                                                                    |
| Permissions declarations                 | Nothing to declare: no sensitive permissions (SMS, call log, location, camera, microphone, accessibility). Full list below.   |
| Advertising ID                           | Not used. Answer "No" to the Advertising ID question.                                                                         |

### Permissions in the release build

Read from the merged release manifest on 15 Dec 2026 (`gradlew :app:processReleaseManifest`). Only
`INTERNET` is the app's own; the plugins bring the rest. Check the list again after a plugin update.

| Permission                                           | Why it is there                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- |
| `INTERNET`                                           | Sync to the user's own cloud account, sign-in, dictionary and model downloads |
| `ACCESS_NETWORK_STATE`                               | ML Kit waits for a connection before it downloads a handwriting model         |
| `POST_NOTIFICATIONS`                                 | The optional study reminder; Android asks the user                            |
| `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`                | The study reminder survives a restart; ML Kit's background downloads          |
| `FOREGROUND_SERVICE`                                 | Part of WorkManager, which ML Kit uses for downloads                          |
| `com.android.vending.BILLING`                        | The one-time unlock through Google Play                                       |
| `<package>.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | AndroidX's own guard: keeps other apps out of the app's receivers             |

Removed in `AndroidManifest.xml`, because no feature uses them: `SCHEDULE_EXACT_ALARM`,
`USE_BIOMETRIC`, `USE_FINGERPRINT` and `USE_CREDENTIALS`.

## Decisions

1. **Does cloud sync count as collection or sharing?** Recommended: answer "no data collected, no
   data shared", because everything goes to the user's own account at the user's request and the
   developer receives nothing. Google's help text says data processed only on device, or sent only to
   user-chosen storage the developer cannot access, need not be declared, but the Console review has
   asked developers to declare Drive-based sync in some cases. Safer fallback if a review challenges it:
   declare "Files and docs" and "App activity" as **collected, optional, encrypted in transit, not
   shared, purpose: App functionality**, and say the user can delete them from their own Drive.
2. **Target audience age band.** Recommended 13+ without a child-directed claim.
