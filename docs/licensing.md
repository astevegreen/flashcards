# Licensing & licence keys

> **Shipping policy (owner, 13 Dec 2026):**
>
> - **Desktop (Windows — Microsoft Store and direct installer):** Free and unlocked (`VITE_ENABLE_LICENSE_GATE` unset/false). No purchase or licence key is required.
> - **Mobile (Google Play and Apple App Store):** Free tier (one local deck of your own + starter decks, no cloud sync) with a one-time native in-app purchase (`unlock_full`, Play Billing / StoreKit 2). Licence keys stay off (`VITE_STORE_LICENSE_KEYS` unset).
> - **Hosted Web / PWA:** Demo / free tier only (`VITE_ENABLE_LICENSE_GATE=true`, starter decks + one local deck, no cloud sync, no purchase or key-entry path).
>
> Because desktop is free and mobile uses store IAP only, **Ed25519 licence keys are not issued or used in shipping builds**. The offline Ed25519 signing/verification tooling below remains in the repository as dormant infrastructure in case direct-sale keys are ever needed in the future.

A licence key is a payload signed with an
Ed25519 **private key** that only the owner holds. The app checks it offline against the matching
**public key**, which is built into the bundle. The scripts need Node (the version in
`package.json`) and nothing else.

## 1. Generate the key pair (once)

Pick a folder outside every git checkout (an offline drive, or a temporary folder if the key goes
straight into a password manager). The folder must exist.

```powershell
node scripts/license-keygen.mjs --out E:\keys\flash-license-private-key.pem
```

It prints `VITE_LICENSE_PUBLIC_KEY=` followed by 64 hex characters, and writes the private key to
the file. It refuses to overwrite a file or to write inside a git working tree, and it never
prints the private key. The file is limited to your user account (mode `0600`; on Windows, a single
access entry). Drives without permissions, such as FAT32 or exFAT, cannot do that. The script warns
you when it sees that the limit did not take, but some systems report such a drive as private: treat
a key on one as readable by anyone who has the drive.

## 2. Keep the private key safe

- Keep it in a password manager (as a secure attachment or note) or on an offline backup, ideally
  both, then delete other copies. The file is **not** passphrase-protected, and copying it elsewhere
  does not carry its permissions along.
- Never put it in the repository, a CI log or CI secret, a `.env` file, chat or email. No build
  needs it. `.gitignore` covers file names containing `license-private-key` as a last resort only.
- If it is lost, you cannot issue more keys for the builds that are out. If it leaks, anyone can
  issue keys. Either way, rotate (section 5).

## 3. Put the public key in a build

The public key is not secret. These build-time settings matter:

| Setting                    | Shipping value by target                                                                                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_ENABLE_LICENSE_GATE` | **Mobile (Play / App Store):** `true` (free tier + Store IAP). **Hosted Web / PWA:** `true` (demo / free tier only). **Desktop (Microsoft Store & direct installer) and personal builds:** unset/`false` (unlocked). |
| `VITE_LICENSE_PUBLIC_KEY`  | Optional (unused in shipping builds). Only needed if you ever enable Ed25519 direct-sale keys; 64 hex characters. Unset or malformed: every licence key is refused.                                                  |
| `VITE_STORE_LICENSE_KEYS`  | Leave unset in every shipping build (Capacitor mobile stores, Microsoft Store, and free desktop). Only set `true` if you ever build a gated direct-download desktop build that accepts Ed25519 keys.                 |

Set them in the build's environment, or locally in `apps/web/.env.production.local` (gitignored;
Vite reads env files from `apps/web/`, not from the repository root):

```powershell
$env:VITE_ENABLE_LICENSE_GATE = 'true'
```

```powershell
$env:VITE_LICENSE_PUBLIC_KEY = '<64 hex characters>'
```

```powershell
pnpm --filter @flash/web build
```

The desktop build (`pnpm --filter @flash/desktop build`) runs that web build itself and inherits the
same environment.

**CI:** each release workflow sets what its target ships with, and `scripts/check-release-env.mjs`
checks the gate:

- `deploy-web.yml` writes `VITE_ENABLE_LICENSE_GATE: 'true'` itself and passes no licence-key setting.
  With the gate on and no public key, the app is the web demo: Settings offers no key field and no
  Restore Purchase. The check fails a web build that has a public key.
- `release-desktop.yml` passes none of the three. The check fails a desktop build whose gate is on.
- `release-android.yml` reads all three from repository secrets. The check needs the gate to be `true`;
  leave the other two unset.

### Store builds: licence keys stay off

Leave `VITE_STORE_LICENSE_KEYS` unset in every Android, iOS, Mac App Store and Microsoft Store build.
Store builds unlock through in-app purchase only, because App Store guideline 3.1.1 restricts key
unlocks. The setting covers the Capacitor and Tauri shells (a sideloaded APK included). Desktop ships
free and ungated, so it needs no key; only a **gated** Tauri build, which no workflow makes, would need
`VITE_STORE_LICENSE_KEYS=true` to accept one. The flag only blocks
entering a new key: a key that was already activated keeps working on Tauri only while the build
still embeds `VITE_LICENSE_PUBLIC_KEY`, because `TauriDesktopLicensePurchase` inherits
`WebLicensePurchase.getEntitlement()`, which re-verifies the stored key against that public key and
does not look at the flag. Without the public key the buyer drops to the free tier.

## 4. Issue a licence key

```powershell
node scripts/license-sign.mjs --key E:\keys\flash-license-private-key.pem --key-id lic-2026-0001 --holder "buyer@example.com"
```

| Option        | Payload field | Meaning                                                    |
| ------------- | ------------- | ---------------------------------------------------------- |
| `--key-id`    | `keyId`       | Required. Your own unique reference for this sale.         |
| `--holder`    | `holder`      | Optional name or email, shown in the app after activation. |
| `--issued-at` | `issuedAt`    | Optional `YYYY-MM-DD` (UTC midnight). Defaults to now.     |

The other signed fields are fixed (`v: 1`, `product: flashcards-unlock-v1`, `edition: lifetime`).

The licence key (`FLASH1.<payload>.<signature>`) is the only line on stdout; give it to the buyer,
who pastes it into Settings. The `Verifies against:` line shows the public key that accepts it: check
it matches the one in your build. The payload is signed, **not encrypted**, so anyone who has the key
can read the key ID and holder. Keep your own private list of issued key IDs and buyers.

## 5. Rotating the key

A build holds exactly one public key, and there is no revocation list. Replacing it (generate a new
pair under a new file name, then rebuild with the new public key) means:

- Every key signed with the old private key **stops working** in builds with the new public key,
  including already activated ones: the app re-checks the stored key, so the buyer drops to the free
  tier (one deck of their own plus the starter decks, no cloud sync) until they enter a new key. Their decks and history stay.
- Re-issue a key to every existing buyer with the new private key (same `--key-id` and `--holder` if
  you like).
- Builds that have not updated keep accepting old keys and refuse new ones. The web app updates
  itself; installed desktop builds do not.
- A single key cannot be cancelled. Rotating is the only way, and it affects all of them.
