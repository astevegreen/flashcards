# Event schema

Every change is an immutable event, and app state (card schedules, decks, statistics) is derived by
replaying them. Events are what [`sync/v1`](./sync-v1.md) segments carry. Types are defined in
`packages/core/src/events/types.ts`.

## Envelope

```json
{ "id": "0193…", "device": "web-0193…", "seq": 4810, "hlc": "0193a1b2c3d4-0000-web-0193…",
  "type": "ReviewRecorded", "v": 1, "payload": { … } }
```

| Field    | Meaning                                                                                                                |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `id`     | UUIDv7                                                                                                                 |
| `device` | ID of the device that wrote the event                                                                                  |
| `seq`    | Per-device counter: gapless and strictly increasing                                                                    |
| `hlc`    | Hybrid logical clock: 12 hex digits of wall-clock ms, `-`, 4 hex counter digits, `-`, device ID. Compared as a string. |
| `type`   | Event type (below). Unknown types must be preserved, not dropped.                                                      |
| `v`      | Payload schema version                                                                                                 |

## Replay rules

- **Reviews:** a card's active reviews are the `ReviewRecorded` events not cancelled by a
  `ReviewUndone`, sorted by `(reviewed_at, hlc, review_id)`. Wall-clock time is never used on its
  own. Each review is applied with the FSRS parameters that were active at its time, unless a later
  `DeckFSRSParamsChanged` with `reschedule_existing: true` re-weights it.
- **Everything else** (note fields, tags, deck settings, layouts, note types, pages, courses,
  preferences): per-field last-write-wins, decided by `hlc`.
- **Derived IDs:** `note_id = uuidv5(deck_id, source_key)` and
  `card_id = uuidv5(note_id, "<layout_id>:<variant>")`, where `variant` is the cloze number or 0.
  Cards themselves are never stored as events.
- **Deck delete (`DeckDeleted`):** the deck keeps a tombstone `T(D)`, the newest delete's `hlc`
  (`deck:<id>:deleted`). What it hides is derived from the final registers, so any delivery order
  agrees, and nothing is removed: every event still applies, and a hidden deck or note is kept
  whole (`deletedDecks`, `deletedNotes`) until a later write shows it again.
  - The **deck** is hidden while its newest `DeckCreated` (its `note_type_id` register) is older
    than `T(D)`. A create after `T(D)` (relinking a Sheet, reimporting, re-adding a starter deck)
    shows it again with the same id. An `archived` written before `T(D)` reads `false`; the
    deck's other settings (name, limits, layouts, FSRS parameters, source, description) are plain
    last-write-wins and carry over. A refresh of a source still linked to `D` (a Google Sheet or
    one of its tabs, a linked file or one of its sheets, a local-folder file) never writes that
    create: the source runner leaves a deleted deck alone, as it leaves an archived one, and the
    row says "Deck deleted" until the user links the source again. That relink writes the create
    and brings `D` back with its old settings. A subscribed or linked `.flashpkg` (a package URL,
    a Drive file, a folder file) refreshes the same way: the package's deleted decks stay out with
    a `deck_deleted` warning until it is subscribed or linked again; an `Inbox/` drop is an import
    and brings them back. A device that saved a source whose deck was unlinked and deleted
    elsewhere drops that row, whichever of the two events reaches it first. A local folder comes back this way only on desktop,
    where the folder's id is its path: on the web each pick gives the folder a new id, so linking
    it again makes new decks and the deleted ones stay deleted.
  - A **note** is hidden, with its cards, while its deck is `D` and its `deck_id` register is
    older than `T(D)`. A note moved out of `D`, or written into it after the delete (a relink
    re-upserts each row), shows. Its other fields keep their newest value, even one written
    before `T(D)`.
  - A **review** counts only when it is newer than the tombstone of the deck its note is in now:
    a note moved to another deck after the delete keeps its reviews, one that comes back to `D`
    starts fresh. Backup counts and the restore summary count only these reviews; restoring a
    backup taken before the delete brings the deck and its notes back with new cards, and counts
    their older reviews under `reviewsNotRestorable` (the tombstone keeps hiding them). Such a review
    is never recorded again, even on a device that never received it: a new event would pass the
    tombstone there while devices holding the original keep it hidden.
  - A note **written into `D` after the delete by a device that had not seen it** is newer than
    `T(D)`, so it shows in `notes`, but `D` itself stays hidden (only a `DeckCreated` shows it), so
    the note has no deck and no cards. Browse, its category list and counts, and MCP
    `search_notes` leave such a note out (`isNoteInShownDeck`); the per-deck screens (Library and
    its Words link, exports, the duplicate finder) never reach it, and Study and Stats walk cards. It comes
    back with `D` when a later create shows the deck again.
  - A **linked Sheet** is not unlinked by the delete: the device's own source list (local, not
    synced) keeps its row. The runner skips a Sheet only while its deck is archived, and a deleted
    deck is not in `decks` at all, so on a device whose list still has the row, the row's own
    Refresh (forced), or any refresh after the Sheet was edited since its last sync (Refresh all,
    the launch check), pulls the Sheet as new; an unchanged Sheet is skipped by those two: it writes a `DeckCreated`
    after `T(D)` and re-upserts every row, which shows the deck again with its old settings and
    fresh cards (old reviews stay hidden). A device that never had the Sheet in its list does
    not recreate it.

## Types

| Type                            | Payload (abridged)                                                                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ReviewRecorded`                | `review_id, card_id, rating (1 Again · 2 Hard · 3 Good · 4 Easy), reviewed_at, tz_offset, duration_ms, answer_mode, typed_answer?, fsrs_params_version, resulting_due_at`                                             |
| `ReviewUndone`                  | `review_id`                                                                                                                                                                                                           |
| `DeckCreated`                   | `deck_id, name, note_type_id, language, settings?, source?, created_at?`                                                                                                                                              |
| `DeckSettingsChanged`           | `deck_id, name?, language?, archived?, settings?` (`new_cards_per_day`, `max_reviews_per_day`, `target_retention`, `new_card_order`, `enabled_layout_ids`, `day_start_hour`; `-1` means "use the collection default") |
| `DeckFSRSParamsChanged`         | `deck_id, params_version, effective_from, params, reschedule_existing?`                                                                                                                                               |
| `DeckDeleted`                   | `deck_id` (hides the deck, its notes, cards and review history on every device; see Replay rules)                                                                                                                     |
| `NoteUpserted`                  | `note_id, deck_id, source_key, fields, tags?, provenance?, created_order?`                                                                                                                                            |
| `NoteArchived` / `NoteRestored` | `note_id` (review history is kept)                                                                                                                                                                                    |
| `NoteTypeChanged`               | `note_type`                                                                                                                                                                                                           |
| `LayoutChanged`                 | `layout`                                                                                                                                                                                                              |
| `PageUpserted`                  | `page_id, slug, title, markdown, lang?, tags?, source?`                                                                                                                                                               |
| `PageRead`                      | `page_id, read_at`                                                                                                                                                                                                    |
| `CourseChanged`                 | `course` (`archived: true` deletes it from the course list)                                                                                                                                                           |
| `MediaAdded`                    | `media: { hash, ext, mime, size, tts_key?, tts_lang_key? }`                                                                                                                                                           |
| `SourceLinked`                  | `target_kind ('deck' \| 'page'), target_id, source`                                                                                                                                                                   |
| `PreferencesChanged`            | `preferences` (partial)                                                                                                                                                                                               |

Times are Unix milliseconds. `tz_offset` is minutes east of UTC (+540 for Korea).
