# Starter-deck inputs

Committed, pinned inputs for the curated onboarding starter decks (Phase 14). The generated decks
live in `packages/core/src/starters/generated/`. Never edit those files by hand.

- `wikidata-ko-lexemes.lock.json`: the Wikidata lexemes (CC0) used for the Korean deck's English
  meanings. Each lexeme is pinned to one revision, with the sha256 of its normalized record.
- `gloss-overrides.json`: the app's own wording for glosses that read as definitions, grammar
  labels or the wrong sense (the fixes accepted from `docs/starter-gloss-review.md`). Keyed by deck
  slug, then by the note's stable key (`nikl:개03:noun`, `unihan:U+7684`). Each entry has `word`
  (the card front), `upstream` (the exact gloss the build derives from the pinned source) and
  `meaning` (what the card shows). The build fails when `word` or `upstream` no longer match, or
  when a key names no note, so an upstream change is reviewed instead of keeping a stale fix. An
  edited note is marked `meaningEdited: true` in the generated module, and the deck description
  says some meanings are reworded by this app. This is not third-party data, so no licence applies.
- `ko-romanization.json`: how each Korean word sounds in English letters (Revised Romanization, the
  South Korean standard, with its sound changes: 작년 is `jangnyeon`), keyed by the note's stable key,
  each with the `word` it was written for. Written by hand; `scripts/starters/romanization.mjs` works
  each one out again by rule, and the build fails when the two differ, when a note has no spelling, or
  when an entry fits no note. A word whose real sound breaks the rules needs an `exception` saying
  why. The build writes them to `generated/ko-sounds.ts`, beside the notes and not in them, so they
  are looked up when a card is shown: decks added from any older release show them at once, no event
  is written and no `contentHash` or release changes. Not third-party data.
- `ko-topics.json`: the topic of each Korean word, keyed by the note's stable key, each with the
  `word` it was written for. Written by hand, one of the 12 topics in `KO_TOPICS`
  (`scripts/starters/tags.mjs`), which also turns the list's level and parts of speech into `Level::`
  and `POS::` tags. The build fails when a word has no topic, when an entry fits no note, or when a
  topic is not in the list. To add a topic, add it to `KO_TOPICS` and move words to it; decks people
  already have get it only through the upgrade below. Not third-party data (KRDict's categories are
  share-alike, so they are not used).
- `media/`: the photos on a few Korean cards (고양이, 개, 바나나), so a learner sees how an image
  card looks. Each is a Wikimedia Commons file its author dedicated to CC0, committed as the exact
  330 px thumbnail Commons serves (no re-encoding) and pinned in `STARTER_IMAGES`
  (`scripts/starters/sources.mjs`: note key, file page, thumbnail URL, the original's SHA-1 and
  the thumbnail's SHA-256). The build reads only these committed files and fails when one no
  longer matches its SHA-256 or its note is gone. It sets the note's `image` field to
  `media:<sha256>` and embeds the bytes (base64) in the deck's lazy chunk; seeding stores them in
  the media store and emits `MediaAdded` before the notes. Only CC0 or public-domain photos, never
  share-alike or unclear licences.

## Credits live at deck level, not on cards

The vocabulary layouts reveal `example` and `notes` as their last step, so a credit there is what
a learner sees on every card. Since 1.2.0 the build keeps both fields free of credits
(`validateNotes` fails on one): `notes` holds learner content only (the Mandarin deck's "Also
read: …" readings) and is otherwise empty. The licences are satisfied at deck level:

- **NIKL list, KOGL Type 1:** requires naming the source (기관, year, work, 공공누리 제1유형) and
  not implying endorsement, not a per-item credit. The KOGL wording is in the catalog source's
  `attribution`, shown in Settings > About & Open Data Licenses and in
  `apps/web/public/THIRD-PARTY-NOTICES.txt`; the deck description names it too.
- **Wikidata lexemes, CC0 1.0:** no attribution required; credited anyway at deck level.
- **Unihan, Unicode License v3:** the copyright and permission notice must appear in copies of
  the data or in associated documentation: `THIRD-PARTY-NOTICES.txt` (full text) and About.
- **Wikimedia Commons photos, CC0 1.0:** no attribution required; each photo's title and author
  are credited anyway in the catalog source, About and `THIRD-PARTY-NOTICES.txt`.

Per-note provenance is metadata beside the fields, never a field: `meaningSource` (the lexeme
id, e.g. `Wikidata L196`, or `Unihan 17.0.0 kDefinition`) and `meaningEdited`. Seeding
(`buildStarterDeckEvents`) does not copy it into events, so the built-in note types and the event
format are unchanged.

## Upgrading decks seeded from an older release

Seeding happens once, at onboarding, so a deck keeps the text of the release it was seeded from.
At launch, `packages/core/src/starters/upgrade.ts` brings a starter deck whose release (its
`DeckCreated.source.package_version`, or a later `StarterDeckUpgraded`) is older than the catalog's
up to date, once per release. Per note, a field changes only while it still exactly equals a value
an older release generated, and only that field is written (`fields_only`, so the note's deck is
left alone), so user edits and moves stay. A log-retained `StarterDeckUpgraded` records the
release without rewriting the deck's source. The older values are rebuilt from the current build data:

- **Notes, 1.0.0 and 1.1.0:** the per-card credit, from `meaningSource` and `meaningEdited`
  (Korean: `Word list: NIKL 한국어 학습용 어휘 목록 (2003), KOGL Type 1. English: Wikidata L…
(CC0)[, edited by this app].`; Mandarin: `[Also read: …. ]Source: Unicode Unihan 17.0.0
(kHanyuPinlu, kMandarin, kDefinition), Unicode License v3[; meaning edited by this app].`). 1.0.0
  never says "edited". The upgrade clears it, or leaves the Mandarin "Also read: …".
- **Meaning, 1.0.0:** the upstream gloss of every note that has a gloss override (overrides came
  in 1.1.0). The build writes them to `generated/legacy-glosses.ts` from each override's
  `upstream`, and `--check` covers that file too.

- **Image, 1.2.0 and older:** no release before 1.3.0 had the photos. The upgrade fills a note's
  empty `image` field only while no event ever wrote that field (its `base_hlc` is empty, so any
  edit wins, even one this device has not seen yet), and emits `MediaAdded` for the photos it
  uses after storing their bytes. A user who set or cleared the image keeps their choice.

`packages/core/tests/starter-upgrade.test.ts` rebuilds the full 1.0.0 to 1.4.0 decks this
way and checks them against the `contentHash` those releases' catalogs recorded. If a re-pin
changes an override's `upstream`, that test fails, so the lost 1.0.0 gloss is reviewed rather than
dropped.

- **Meaning, 1.3.0 and older:** the Mandarin notes whose override first shipped in 1.4.0 (是 去 们
  自 面 力 走, listed in `REWORDED_IN_1_4_0` in `upgrade.ts`) showed the upstream gloss in every
  older release, the same `legacy-glosses.ts` value 1.0.0 used. 1.3.0 also had today's fields,
  photos included.

- **Tags, 1.4.0 and older:** the Korean notes had the word list's own tags (`nikl-a`, `noun`). The
  build writes each note's old tags, and what each became, to `generated/legacy-tags.ts`. The upgrade
  swaps them only while the note still has all of them and keeps any tag the user added; a note
  whose old tags were changed is left alone. `StarterNoteUpgraded.tags` holds the new list and the
  time of the tags it replaces, so a tag edit this device had not seen wins in any order. An app
  older than 1.5.0 ignores it and shows the old tags. `StarterDeckUpgraded.tag_renames` records
  which tag became which, and a Study Set saved before it is read with both
  (`packages/core/src/study/starter-set-tags.ts`); the saved set is never rewritten. Because parts of
  speech were folded, a set of pronouns now picks every noun of the deck. A set saved after
  the upgrade, on a device that had not received it yet, keeps only the old tag.

The upgrade only runs while the catalog is at `STARTER_UPGRADE_TARGET` (1.5.0). A release that
changes deck text again must first teach the upgrade the outgoing release's values (a formula over
the new data, or a table the build writes before the data changes, as `legacy-glosses.ts` does for
1.0.0) and then move the target; until then a test fails, and no deck is stamped as current while
it still shows text the upgrade can't recognise.

Korean example sentences stay empty: no open source passed the licence gate in a pinned,
offline-reproducible form (see `docs/follow-ups.md`). They are never invented.

## Rebuild

```sh
node scripts/fetch-starter-sources.mjs   # network: pinned NIKL list, Unihan 17.0.0, lexeme revisions
node scripts/build-starter-decks.mjs     # offline, deterministic; --check verifies the committed output
```

Before committing any change to the generated modules (or to the builder, the lock file or the
pinned sources), run `node scripts/build-starter-decks.mjs --check` with the cache present. CI has
no cache: it tests the builder on fixtures and checks the committed decks against their catalog
`contentHash`, so it does not catch a hand edit that also updates the hash.

To pick up newer Wikidata lexemes, run `node scripts/fetch-starter-sources.mjs --discover`, review
the lock-file diff and the rebuilt decks, then commit both. Licences and the sources that were
rejected are recorded in `scripts/starters/sources.mjs`, `apps/web/public/THIRD-PARTY-NOTICES.txt`
and the table below.

## Rejected sources

Not used: each needs a licence that permits commercial redistribution in a paid app without
share-alike, non-commercial or no-derivatives terms. The owner decides whether any of these is
acceptable (checked 2026-11-22).

| Source                                         | Licence                                      | Classification                       | Reference                                                   |
| ---------------------------------------------- | -------------------------------------------- | ------------------------------------ | ----------------------------------------------------------- |
| JMdict / EDICT (Japanese glosses)              | CC BY-SA 4.0                                 | Share-alike                          | https://www.edrdg.org/edrdg/licence.html                    |
| KANJIDIC2 (kanji readings, meanings)           | CC BY-SA 4.0                                 | Share-alike                          | https://www.edrdg.org/edrdg/licence.html                    |
| CC-CEDICT (Mandarin glosses)                   | CC BY-SA 4.0                                 | Share-alike                          | https://cc-cedict.org/wiki/                                 |
| KRDict 한국어기초사전 (Korean glosses)         | CC BY-SA 2.0 KR                              | Share-alike                          | https://krdict.korean.go.kr/kboardPolicy/copyRightTermsInfo |
| Wiktionary                                     | CC BY-SA 4.0 and GFDL                        | Share-alike                          | https://en.wiktionary.org/wiki/Wiktionary:Copyrights        |
| tanos.co.uk JLPT lists                         | No clear licence; glosses derive from JMdict | Unclear (and share-alike via JMdict) | http://www.tanos.co.uk/jlpt/                                |
| HSK word lists (Chinese Testing International) | No open licence published                    | Unclear                              | https://www.chinesetest.cn/                                 |

An option not yet built: a Japanese kanji starter from Unihan 17.0.0 alone (kJoyoKanji, kJapanese
readings, kDefinition; all Unicode License v3). Unihan has no Japanese frequency or grade field,
and kDefinition glosses are Chinese-oriented, so the deck's selection and meanings would be weaker
than the Korean and Mandarin decks.
