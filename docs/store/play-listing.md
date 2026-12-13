> **DRAFT — not legal advice — for owner approval; not published**
>
> Every claim below was taken from `docs/design_blueprint.md`, `docs/store-listing-and-sunset.md`, the
> code and the e2e specs on 9 Dec 2026. Delete a line that the release build does not back. Limits are
> Google Play's: title 30 characters, short description 80, full description 4000.

# Google Play listing — [OWNER: app name]

| Field              | Draft                                                                          |
| ------------------ | ------------------------------------------------------------------------------ |
| App name (≤30)     | [OWNER: app name] (placeholder; the name and domain are undecided)             |
| Package            | `app.flashcards.localfirst`                                                    |
| Default language   | English (United States) [OWNER: confirm]                                       |
| Category           | Education (alternative: Books & Reference)                                     |
| Tags               | Education, Language learning, Flashcards [OWNER: pick from the Console's list] |
| Contact email      | [OWNER: contact email]                                                         |
| Website            | [OWNER: website]                                                               |
| Privacy policy URL | [OWNER: URL of the published privacy policy]                                   |
| Price              | Free, with one in-app purchase: one-time unlock [OWNER: price]                 |

## Short description (≤80)

```text
Offline flashcards for Korean, Japanese and Chinese, with dictionaries.
```

(71 characters.)

## Full description (≤4000)

```text
[OWNER: app name] is a flashcard app for learning Korean, Japanese and Chinese that works fully offline. Your decks and study history live on your device. There are no accounts, no ads and no tracking, and you can study as long as you like without ever connecting anything.

SPACED REPETITION THAT FITS YOU
Cards are scheduled with FSRS-6, a modern spaced-repetition algorithm, so you review a word when you are about to forget it. Undo your last rating if you tapped the wrong button.

STUDY THE WAY YOU LEARN
Choose how each card is asked: flip the card, type the answer, pick from choices, fill in a cloze, listen, or draw the character. Furigana, Hangul over Hanja and pinyin display on cards where the text carries them.

BUILT-IN DICTIONARIES, OFFLINE
Download dictionary packs once and look words up without a connection: Korean Basic Dictionary, JMdict and KANJIDIC2 for Japanese, CC-CEDICT for Chinese, and Hanja readings from Unicode Unihan. Search by word, reading or meaning, browse by level and topic, or draw a character to find it. Stroke-order animations for Japanese kanji and Chinese characters are available as downloadable packs.

START QUICKLY
Open the app and pick a starter deck, or build your own. Add cards one at a time, paste in a list, or import CSV/TSV and .flashpkg files. Find and replace, duplicate finder and per-deck options help you keep a large collection tidy.

YOUR DATA STAYS YOURS
Everything is stored on your device. If you want your decks on more than one device, you can sync through your own Google Drive, OneDrive or Dropbox, or a folder you choose; the app uses only its own hidden folder. You can also link Google Sheets or Docs as card sources. We run no servers that hold your data and we cannot read it. Export your decks any time.

PRICING
Free to try on Android: one deck of your own plus the starter decks, every study mode, offline, with no time limit. One-time unlock on Google Play: unlimited decks and cloud sync, paid once. No subscription, ever. The Windows desktop companion app is free.

IF WE EVER STOP
Your installed copy keeps working offline. Sync keeps working through your own cloud account. We commit to publishing the source code and a final build without the unlock check, and the file formats are documented.

OPEN DATA, CREDITED
Dictionary and stroke data come from open projects (EDRDG, MDBG, KanjiVG, NIKL, Make Me a Hanzi, Unicode). Credits and licences are in Settings > About & Open Data Licenses.

Questions or feedback: [OWNER: contact email]
```

[OWNER: check the character count in the Console. Remove any line for a feature that you hold back
from the first release, for example draw-to-find lookup, or the Dropbox/OneDrive connectors if they are
not configured in the Play build.]

## Feature bullets (for the graphic or the Console's highlights)

- Offline-first: no account needed, no ads, no tracking
- FSRS-6 spaced repetition with undo
- Six study modes: flip, type, choice, cloze, listen, draw
- Offline Korean, Japanese and Chinese dictionaries with Hanja and stroke order
- Import CSV/TSV and .flashpkg; export any time
- Optional sync through your own Google Drive, OneDrive or Dropbox
- Free for one deck; one-time unlock, no subscription

## What's new (first release, ≤500)

```text
First release. Study Korean, Japanese and Chinese flashcards offline with FSRS-6 scheduling, six study modes, built-in downloadable dictionaries and starter decks. Optional sync through your own Google Drive, OneDrive or Dropbox. Free for one deck; one-time unlock for more.
```

## Graphic assets

| Asset             | Spec                              | Source                                          |
| ----------------- | --------------------------------- | ----------------------------------------------- |
| App icon          | 512x512 PNG, 32-bit, ≤1 MB        | [OWNER: final icon]                             |
| Feature graphic   | 1024x500 JPG/PNG, no transparency | [OWNER: design; use the study screens]          |
| Phone screenshots | 2-8, 16:9 or 9:16, 320-3840 px    | `pnpm screenshots:store` > `phone/` (1081x1921) |
| 7-inch tablet     | up to 8                           | `tablet-7in/` (1200x1920)                       |
| 10-inch tablet    | up to 8                           | `tablet-10in/` (1600x2560)                      |

## Screenshot captions

| File                  | Caption                                          |
| --------------------- | ------------------------------------------------ |
| `01-study-front.png`  | Study a card: front of a Korean flashcard        |
| `02-study-answer.png` | Reveal the answer and rate how well you knew it  |
| `03-library.png`      | Your decks in one place                          |
| `04-dictionary.png`   | Offline dictionary: browse by level and topic    |
| `05-settings.png`     | Downloadable packs, sync and options in Settings |

Note: the generated shots use the sample decks and the small starter dictionary packs of a dev
build, so the dictionary shows only a few dozen headwords. Re-shoot against real packs (see
`docs/publishing-packs.md`) before submitting, or the dictionary screen will under-sell the app.
