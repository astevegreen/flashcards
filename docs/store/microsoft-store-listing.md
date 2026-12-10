> **DRAFT — not legal advice — for owner approval; not published**
>
> Microsoft Store is the second PC channel; direct download comes first (owner, 9 Dec 2026). The
> descriptions mirror the Play draft so the two stay consistent. Store limits: title up to 256
> characters (keep it short), short description 100, description 10000, up to 7 keywords of 40
> characters, what's new 1500.

# Microsoft Store listing — [OWNER: app name]

| Field              | Draft                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Product name       | [OWNER: app name]                                                                                                                           |
| Category           | Education (sub-category: Language learning if offered) [OWNER: confirm in Partner Center]                                                   |
| Price              | Free, with an add-on: one-time unlock [OWNER: price]. Store builds unlock through the Store only, never licence keys (`docs/licensing.md`). |
| Age rating         | Complete the IARC form with the answers in `play-content-rating.md`                                                                         |
| Privacy policy URL | [OWNER: URL of the published privacy policy]                                                                                                |
| Website / support  | [OWNER: website] · [OWNER: contact email]                                                                                                   |
| Supported devices  | Windows 10/11 PC (the Tauri desktop app) [OWNER: confirm minimum Windows build]                                                             |

## Short description (≤100)

```text
Offline Korean, Japanese and Chinese flashcards with spaced repetition and built-in dictionaries.
```

(98 characters.)

## Description (≤10000)

```text
[OWNER: app name] is a flashcard app for learning Korean, Japanese and Chinese. It works fully offline: your decks and study history are stored on your PC. There are no accounts, no ads and no tracking, and you can study for as long as you like without connecting anything.

SPACED REPETITION
Cards are scheduled with FSRS-6, a modern spaced-repetition algorithm, so you review each word when you are about to forget it. Undo your last rating if you hit the wrong key. Rate with the keyboard: Space to reveal, number keys to rate.

SIX WAYS TO STUDY
Flip the card, type the answer, pick from choices, fill in a cloze, listen, or draw the character. Furigana, Hangul over Hanja and pinyin display on cards where the text carries them.

OFFLINE DICTIONARIES
Download the dictionary packs once and look words up without a connection: the Korean Basic Dictionary, JMdict and KANJIDIC2 for Japanese, CC-CEDICT for Chinese, and Hanja readings from Unicode Unihan. Search by word, reading or meaning, browse by level and topic, or draw a character to find it. Stroke-order data for Japanese kanji and Chinese characters is available as a downloadable pack.

START QUICKLY
Pick a starter deck on first launch, or build your own: add cards one by one, paste a list, or import CSV/TSV and .flashpkg files. Find and replace, a duplicate finder and per-deck options keep a large collection tidy.

YOUR DATA STAYS YOURS
Everything is stored on your PC. To use more than one device, you can sync through your own Google Drive, OneDrive or Dropbox account, or through a folder you choose, such as one a cloud client already mirrors. The app uses only its own folder in your account. You can also link Google Sheets or Docs as card sources and watch an Inbox folder for deck files. We run no servers that hold your data and cannot read it. Export your decks at any time.

PRICING
Free: one deck, every study mode, offline, with no time limit. The starter decks do not count toward that deck. One-time unlock: unlimited decks and cloud sync, paid once. No subscription.

IF WE EVER STOP
Your installed copy keeps working offline, and sync keeps working through your own cloud account. We commit to publishing the source code and a final build without the unlock check, and the file formats are documented.

OPEN DATA, CREDITED
Dictionary and stroke data come from open projects (EDRDG, MDBG, KanjiVG, NIKL, Make Me a Hanzi, Unicode). Credits and licences are in Settings > About & Open Data Licenses.
```

[OWNER: keep only features present in the Store build. The "Inbox folder" and linked-sources lines are
from the desktop app (`tools/cli inbox`, `@flash/platform-tauri`); confirm both are in the first
release.]

## Feature bullets (the Store's "Features", up to 20, 200 characters each)

- Works offline: no account, no ads, no tracking
- FSRS-6 spaced repetition with undo and keyboard shortcuts
- Six study modes: flip, type, choice, cloze, listen, draw
- Offline Korean, Japanese and Chinese dictionaries, with Hanja readings and stroke order
- Import CSV/TSV and .flashpkg decks; export any time
- Optional sync through your own Google Drive, OneDrive, Dropbox or a folder
- Free for one deck; one-time unlock, no subscription

## Search terms (up to 7, ≤40 characters each)

1. flashcards
2. spaced repetition
3. learn Korean
4. learn Japanese
5. learn Chinese
6. Hanja kanji dictionary
7. offline study

## What's new (first release, ≤1500)

```text
First release. Study Korean, Japanese and Chinese flashcards offline with FSRS-6 scheduling, six study modes, downloadable dictionaries and starter decks. Optional sync through your own Google Drive, OneDrive or Dropbox. Free for one deck; one-time unlock for more.
```

## Screenshots

Partner Center takes 1 to 10 screenshots at 1366x768 or larger (up to 3840x2160), PNG. Use the desktop
sets from `pnpm screenshots:store`: `desktop-1920x1080/` (preferred) and `desktop-1366x768/`.

| File                  | Caption                                                    |
| --------------------- | ---------------------------------------------------------- |
| `01-study-front.png`  | Study a card with the keyboard or the mouse                |
| `02-study-answer.png` | Reveal the answer, rate it, and the next review is planned |
| `03-library.png`      | Your decks in one place                                    |
| `04-dictionary.png`   | Offline dictionary: browse by level and topic              |
| `05-settings.png`     | Downloadable packs, sync and options in Settings           |

Re-shoot against the real dictionary packs before submitting (the generated shots use the small
starter packs of a dev build). A store logo set (300x300, 150x150, 71x71, 44x44) and a 1080x1080
or 2160x3240 poster are also needed: [OWNER: final art].
