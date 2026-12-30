import type {
  AnswerMode,
  CollectionPreferences,
  Course,
  DeckSettings,
  FSRSParamsConfig,
  Layout,
  MediaEntry,
  NoteType,
  Provenance,
  ReviewRating,
  SourceRef,
} from '../model/types.ts';

export interface ReviewRecordedPayload {
  review_id: string;
  card_id: string;
  rating: ReviewRating;
  reviewed_at: number; // Unix ms
  tz_offset: number; // minutes offset from UTC (e.g. +540 for KST, -300 for EST)
  duration_ms: number;
  answer_mode: AnswerMode;
  typed_answer?: string;
  fsrs_params_version: number;
  resulting_due_at: number; // Unix ms
}

export interface ReviewUndonePayload {
  review_id: string;
}

export interface DeckCreatedPayload {
  deck_id: string;
  name: string;
  note_type_id: string;
  language: string;
  settings?: Partial<DeckSettings>;
  source?: SourceRef;
  created_at?: number;
}

export interface DeckSettingsChangedPayload {
  deck_id: string;
  name?: string;
  language?: string;
  archived?: boolean;
  settings?: Partial<DeckSettings>;
}

/**
 * Sets a deck's plain-text description (an empty string clears it), shown on the deck overview
 * before study. Log-retained like the deck organization events: replay keeps it in
 * `unknownEvents` and `decks/description.ts` folds it on demand (HLC last-writer-wins per deck),
 * so nothing new runs on the study screen and snapshots stay byte-compatible.
 */
export interface DeckDescriptionChangedPayload {
  deck_id: string;
  description: string;
  /**
   * Written by a `.flashpkg` import or the starter catalog, not the user. Any description event
   * the user wrote (including a clear) wins over every package one, whatever their HLCs.
   */
  from_package?: true;
}

export interface DeckFSRSParamsChangedPayload {
  deck_id: string;
  params_version: number;
  effective_from: number; // Unix ms
  params: FSRSParamsConfig;
  reschedule_existing?: boolean;
}

export interface NoteUpsertedPayload {
  note_id: string;
  deck_id: string;
  source_key: string;
  fields: Record<string, string>;
  tags?: string[];
  provenance?: Provenance;
  created_order?: number;
  /**
   * Only `fields` (and `tags`, when present) apply: replay leaves the note's `deck_id` and
   * `source_key` registers alone, so a background edit never moves back a note that another
   * device moved concurrently. `deck_id`/`source_key` are still sent, for older builds (they apply
   * them as before). Written by the starter-deck upgrade.
   */
  fields_only?: true;
  /**
   * Written by a starter-deck seed (`buildStarterDeckEvents`), not the user. For each field, any
   * write without it wins over every seed write, whatever their HLCs; seeds order among
   * themselves by HLC (`events/starter-upgrades.ts`). Absent on older seeds; older builds ignore
   * it and order by HLC alone.
   */
  starter_seed?: true;
}

export interface NoteArchivedPayload {
  note_id: string;
}

export interface NoteRestoredPayload {
  note_id: string;
}

export interface NoteTypeChangedPayload {
  note_type: NoteType;
}

export interface LayoutChangedPayload {
  layout: Layout;
}

export interface PageUpsertedPayload {
  page_id: string;
  slug: string;
  title: string;
  markdown: string;
  lang?: string;
  tags?: string[];
  source?: SourceRef;
}

export interface PageReadPayload {
  page_id: string;
  read_at: number;
}

export interface CourseChangedPayload {
  course: Course;
}

export interface MediaAddedPayload {
  media: MediaEntry;
}

/**
 * Removes a media file no note uses from the collection (Check media). It stays removed unless a
 * later (higher-HLC) `MediaAdded` adds the same hash again: replay keeps the newest add and the
 * newest removal per hash in `fieldHlcs` (`media:<hash>:added` / `media:<hash>:removed`), so any
 * delivery order converges. Older builds keep it in `unknownEvents` and still list the file.
 */
export interface MediaRemovedPayload {
  hash: string;
}

/**
 * Deletes a deck on every device. It sets one tombstone, `deck:<id>:deleted` in `fieldHlcs` (the
 * newest delete's HLC), and replay hides whatever was written before it: the deck until a newer
 * `DeckCreated` (relinking a Sheet, re-adding a starter deck), each note still in it by an older
 * `deck_id`, and every review older than it of a card whose note is in the deck now. Nothing is
 * removed, so any delivery order shows the same. See `docs/formats/events.md` for the rules.
 */
export interface DeckDeletedPayload {
  deck_id: string;
}

export interface SourceLinkedPayload {
  target_kind: 'deck' | 'page';
  target_id: string;
  source: SourceRef;
}

/**
 * Unlinks a deck's or page's source on every device: the target keeps its notes, cards and review
 * history but loses `source`, so no device lists or refreshes it as a linked source any more. It
 * shares the `deck:<id>:source` / `page:<id>:source` LWW register with `SourceLinked`, so the
 * newer of an unlink and a (re)link wins under any delivery order. Older builds that do not know
 * it keep it untouched in `unknownEvents` (§4.2); hydrating their snapshots folds it back in.
 */
export interface SourceUnlinkedPayload {
  target_kind: 'deck' | 'page';
  target_id: string;
}

export interface PreferencesChangedPayload {
  preferences: Partial<CollectionPreferences>;
}

/**
 * Phase 9 card control. Suspension is tracked as two grow-only HLC registers per card
 * (`card:<id>:suspend` / `card:<id>:unsuspend` in `fieldHlcs`): the card is suspended when its
 * newest `CardSuspended` HLC is greater than its newest `CardUnsuspended` HLC. Max-merge is
 * commutative and idempotent, so replay converges under any delivery order, and older builds
 * that do not know these types keep them untouched in `unknownEvents` (§4.2).
 */
export interface CardSuspendedPayload {
  card_id: string;
  /** Why the card was suspended. `leech` = optional leech auto-suspend at review time. */
  reason?: 'manual' | 'leech';
  /** The review that made the card a leech (leech auto-suspend only; Undo unsuspends it). */
  review_id?: string;
}

export interface CardUnsuspendedPayload {
  card_id: string;
}

/**
 * Set-union tag add (automatic `leech` tagging and the leech backfill). Unlike `NoteUpserted`,
 * which rewrites the whole tag list, this only adds tags, so concurrent adds on several devices
 * converge without duplicates and never undo a concurrent tag edit. Replay rules:
 * `events/tag-adds.ts`. Older builds keep it untouched in `unknownEvents` (§4.2).
 */
export interface NoteTagsAddedPayload {
  note_id: string;
  /** Tags to add (stored NFC, trimmed, lowercase). */
  tags: string[];
  /** Why: `leech` = a review reached the leech threshold; `leech-backfill` = see `planLeechBackfill`. */
  reason?: 'leech' | 'leech-backfill';
}

/**
 * Phase 9 study-side events (Study Sets, custom study). They are **log-retained**: replay keeps
 * them verbatim in `CollectionState.unknownEvents` (they are deliberately not listed in
 * {@link isKnownEventType}), exactly like an older build that does not know them. The study
 * views in `study/custom-study.ts` and the new-card limit in `study/queue.ts` fold them on
 * demand with order-independent rules, so the snapshot and sync formats stay byte-compatible
 * (no `format_version` bump) and every build preserves them untouched (§4.2).
 */
export type StudySetMode = 'schedule' | 'practice';

/**
 * Creates or edits a named Study Set. Each present field is a per-field LWW register decided by
 * the event HLC (a rename on one device and a filter edit on another both survive).
 */
export interface StudySetSavedPayload {
  set_id: string;
  name?: string;
  /** Normalized `CardFilter` (see `normalizeCardFilter`). */
  filter?: unknown;
  mode?: StudySetMode;
  /**
   * Set on the filter-only saves a category rename / merge / delete writes in the background
   * (`planStudySetTagRewrites`). Such a save updates its field registers but never creates a set
   * or brings back one that another device deleted: only a user's own save does that.
   */
  tag_rewrite?: true;
}

/** Deletes a Study Set: it stays deleted unless a later (higher-HLC) `StudySetSaved` edits it. */
export interface StudySetDeletedPayload {
  set_id: string;
}

/**
 * One answer in a cram / practice session. Never touches FSRS state, due dates, daily limits or
 * the scheduled queue: it only drives the practice session it belongs to (`session_id`).
 */
export interface PracticeRecordedPayload {
  practice_id: string;
  session_id: string;
  card_id: string;
  rating: ReviewRating;
  practiced_at: number; // Unix ms
  tz_offset: number;
  duration_ms: number;
  answer_mode: AnswerMode;
}

export interface PracticeUndonePayload {
  practice_id: string;
}

/**
 * Custom study "extra new cards today": grants `extra` more new cards, shared by the whole scope
 * (`deck_ids`, empty = every deck, and optional `categories`), for the study day that contains
 * `raised_at` (in `tz_offset`, with each deck's rollover hour). It is one pool, not a per-deck
 * bonus: only new cards inside the scope may use it, beyond each deck's normal daily limit.
 * Additive and deduplicated by `raise_id`, so it converges under any order.
 */
export interface NewCardLimitRaisedPayload {
  raise_id: string;
  deck_ids: string[];
  extra: number;
  raised_at: number; // Unix ms
  tz_offset: number;
  /** Optional normalized `CategoryCriterion` (note tags) the extra new cards must match. */
  categories?: unknown;
}

/**
 * Shared deck option presets and one level of deck folders. Log-retained like the Study Set
 * events above: replay keeps them in `unknownEvents` and `decks/organization.ts` folds them on
 * demand (per-field HLC last-writer-wins), so snapshots and sync stay byte-compatible.
 * Scheduling never reads them: a preset's retention and weights reach FSRS only through ordinary
 * per-deck `DeckFSRSParamsChanged` events (see `buildPresetParamsPayloads`).
 */
export interface DeckPresetSettings {
  new_cards_per_day: number;
  max_reviews_per_day: number;
  target_retention: number;
}

/** Creates or edits a preset; each present field is its own LWW register. */
export interface DeckPresetSavedPayload {
  preset_id: string;
  name?: string;
  settings?: Partial<DeckPresetSettings>;
  /** FSRS weights shared by the preset's decks (set by the pooled optimizer). */
  w?: number[];
  /**
   * Written by a `.flashpkg` import, not the user. For each field, any save the user wrote wins
   * over every package save, whatever their HLCs (as for deck descriptions). Absent on older events.
   */
  from_package?: true;
}

/** Deletes a preset for good; a `DeckPresetSaved` with a later HLC does not bring it back. */
export interface DeckPresetDeletedPayload {
  preset_id: string;
}

export interface DeckFolderSavedPayload {
  folder_id: string;
  name: string;
  /** Written by a `.flashpkg` import; the user's own saves win over it (see `DeckPresetSaved`). */
  from_package?: true;
}

export interface DeckFolderDeletedPayload {
  folder_id: string;
}

/**
 * Puts a deck in a preset and/or a folder. Each present field is a per-deck LWW register; `null`
 * means own settings / no folder.
 */
export interface DeckGroupingChangedPayload {
  deck_id: string;
  preset_id?: string | null;
  folder_id?: string | null;
}

/**
 * Records that the starter-deck upgrade (`starters/upgrade.ts`) brought a starter deck's text up
 * to `package_version`, so no device runs it again for that release. Log-retained (kept in
 * `unknownEvents`, folded by the upgrade only): unlike a `SourceLinked`, it never rewrites the
 * deck's source register, so it cannot undo another device's concurrent unlink.
 */
export interface StarterDeckUpgradedPayload {
  deck_id: string;
  package_version: string;
  /**
   * The ids of the deck's release records (`StarterDeckSeeded` and `StarterDeckUpgraded`) the
   * upgrading device had seen, sorted by code unit. A record of an older release missing from
   * every upgrade's list makes a device at the current release check the deck again
   * (`starters/upgrade.ts`). Absent before seed markers: such an upgrade saw none.
   */
  seen?: string[];
  /**
   * Old tag -> new tag, for a release that replaced the deck's tags. Study Sets saved before this
   * event are read with the new ones too (`study/starter-set-tags.ts`).
   */
  tag_renames?: Record<string, string>;
}

/**
 * The seed marker: records that the events this device stamped from `from_hlc` up to (not
 * including) this event's own HLC are the seed of a starter deck at `package_version`
 * (`starters/index.ts`). Replay reads a field register in that range as a seed of that release,
 * never as an edit, whatever the device clock was (`events/starter-upgrades.ts`). Log-retained.
 */
export interface StarterDeckSeededPayload {
  deck_id: string;
  package_version: string;
  from_hlc: string;
}

/** One field of a `StarterNoteUpgraded`. */
export interface StarterFieldUpgrade {
  /** The current release's text. */
  value: string;
  /** The HLC of the field register the upgrade saw holding an older release's text. */
  base_hlc: string;
}

/** The tags of a `StarterNoteUpgraded`. */
export interface StarterTagsUpgrade {
  /** The current release's tags, then any the user had added. */
  value: string[];
  /** The HLC of the tags register the upgrade saw. */
  base_hlc: string;
}

/**
 * The starter-deck upgrade's new text for one note's fields. Log-retained, like
 * `StarterDeckUpgraded`, and folded by replay so that an edit of the field the upgrading device
 * had not seen always wins (see `events/starter-upgrades.ts`). It never writes the field register.
 */
export interface StarterNoteUpgradedPayload {
  note_id: string;
  fields: Record<string, StarterFieldUpgrade>;
  /** The note's new tags, when they change. Absent before 1.5.0; older builds ignore it. */
  tags?: StarterTagsUpgrade;
  /** The release the values are from. Absent before seed markers, when every upgrade was 1.2.0. */
  package_version?: string;
}

/**
 * Records that the app offered once to set a Sentence, Cloze or Grammar deck's language to the
 * one its text is written in (`decks/language-offer.ts`), and whether the user took it. The
 * language change itself is a `DeckSettingsChanged`; this event only stops the offer coming back
 * for that deck. Log-retained (kept in `unknownEvents`, folded by that module only), so it syncs,
 * replays and survives snapshots without touching any register.
 */
export interface DeckLanguageOfferedPayload {
  deck_id: string;
  /** The language the deck's text looked like. */
  language: string;
  accepted: boolean;
}

export interface EventPayloadMap {
  ReviewRecorded: ReviewRecordedPayload;
  ReviewUndone: ReviewUndonePayload;
  DeckCreated: DeckCreatedPayload;
  DeckSettingsChanged: DeckSettingsChangedPayload;
  DeckFSRSParamsChanged: DeckFSRSParamsChangedPayload;
  DeckDeleted: DeckDeletedPayload;
  DeckDescriptionChanged: DeckDescriptionChangedPayload;
  NoteUpserted: NoteUpsertedPayload;
  NoteArchived: NoteArchivedPayload;
  NoteRestored: NoteRestoredPayload;
  NoteTypeChanged: NoteTypeChangedPayload;
  LayoutChanged: LayoutChangedPayload;
  PageUpserted: PageUpsertedPayload;
  PageRead: PageReadPayload;
  CourseChanged: CourseChangedPayload;
  MediaAdded: MediaAddedPayload;
  MediaRemoved: MediaRemovedPayload;
  SourceLinked: SourceLinkedPayload;
  SourceUnlinked: SourceUnlinkedPayload;
  PreferencesChanged: PreferencesChangedPayload;
  CardSuspended: CardSuspendedPayload;
  CardUnsuspended: CardUnsuspendedPayload;
  NoteTagsAdded: NoteTagsAddedPayload;
  StudySetSaved: StudySetSavedPayload;
  StudySetDeleted: StudySetDeletedPayload;
  PracticeRecorded: PracticeRecordedPayload;
  PracticeUndone: PracticeUndonePayload;
  NewCardLimitRaised: NewCardLimitRaisedPayload;
  DeckPresetSaved: DeckPresetSavedPayload;
  DeckPresetDeleted: DeckPresetDeletedPayload;
  DeckFolderSaved: DeckFolderSavedPayload;
  DeckFolderDeleted: DeckFolderDeletedPayload;
  DeckGroupingChanged: DeckGroupingChangedPayload;
  StarterDeckUpgraded: StarterDeckUpgradedPayload;
  StarterDeckSeeded: StarterDeckSeededPayload;
  StarterNoteUpgraded: StarterNoteUpgradedPayload;
  DeckLanguageOffered: DeckLanguageOfferedPayload;
}

export type KnownEventType = keyof EventPayloadMap;

export interface EventEnvelope<TType extends string = string, TPayload = unknown> {
  id: string; // UUIDv7
  device: string; // device ID
  seq: number; // per-device, gapless, strictly increasing
  hlc: string; // hybrid logical clock
  type: TType;
  v: number; // event schema version
  payload: TPayload;
}

export type KnownEvent = {
  [K in KnownEventType]: EventEnvelope<K, EventPayloadMap[K]>;
}[KnownEventType];

/** Forward-compatible event type: preserves unknown future event types untouched. */
export type UnknownEvent = EventEnvelope<string, unknown>;

export type FlashEvent = KnownEvent | UnknownEvent;

/**
 * Event types `applyKnownEvent` handles. Log-retained types are intentionally absent: they fall
 * through to `unknownEvents`, which every build serializes into snapshots untouched.
 */
export function isKnownEventType(type: string): type is KnownEventType {
  return (
    type === 'ReviewRecorded' ||
    type === 'ReviewUndone' ||
    type === 'DeckCreated' ||
    type === 'DeckSettingsChanged' ||
    type === 'DeckFSRSParamsChanged' ||
    type === 'DeckDeleted' ||
    type === 'NoteUpserted' ||
    type === 'NoteArchived' ||
    type === 'NoteRestored' ||
    type === 'NoteTypeChanged' ||
    type === 'LayoutChanged' ||
    type === 'PageUpserted' ||
    type === 'PageRead' ||
    type === 'CourseChanged' ||
    type === 'MediaAdded' ||
    type === 'MediaRemoved' ||
    type === 'SourceLinked' ||
    type === 'SourceUnlinked' ||
    type === 'PreferencesChanged' ||
    type === 'CardSuspended' ||
    type === 'CardUnsuspended' ||
    type === 'NoteTagsAdded'
  );
}
