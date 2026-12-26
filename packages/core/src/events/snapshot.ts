import type {
  Card,
  CollectionPreferences,
  Course,
  Deck,
  DeckFSRSParamsVersion,
  Layout,
  MediaEntry,
  Note,
  NoteType,
  Page,
  ReviewRecord,
} from '../model/types.ts';
import {
  getTotalAppliedEventCount,
  type CollectionState,
  type PendingDeckPatch,
  type PendingPagePatch,
} from './replay.ts';
import { forEachAppliedEvent, markEventApplied } from './applied-events.ts';
import { forEachUnpackedCard, packCards, type PackedCards } from './card-pack.ts';
import { forEachUnpackedFieldHlc, packFieldHlcs, type PackedFieldHlcs } from './field-hlc-pack.ts';
import { sortIfNeeded } from './pack-util.ts';
import { RegisterMap } from './register-map.ts';
import { ReviewLog } from './review-log.ts';
import {
  PackedReviewIndex,
  PackedReviewRows,
  packReviews,
  type PackedReviews,
} from './review-pack.ts';
import { parseTagAddKey, seedTagAddIndex } from './tag-adds.ts';
import {
  applyDeckDeletesFromUnknown,
  canonicalizeAllStarterUpgradeNotes,
  canonicalizeAllTagAddNotes,
  canonicalizeOptionalCards,
  foldMediaRemovedFromUnknown,
  foldSourceUnlinkedFromUnknown,
  foldSuspensionEventsFromUnknown,
  foldTagAddEventsFromUnknown,
  restoreDeckCreateSettingsRecords,
} from './snapshot-upgrade.ts';
import { compareHlc } from '../hlc.ts';
import {
  isFullyPackedSnapshot,
  isPackedSnapshot,
  SERIALIZED_STATE_FORMAT_VERSION,
} from './snapshot-format.ts';
import type { UnknownEvent } from './types.ts';
import { compareCodeUnits } from '../compare.ts';
import { addToMapSet } from '../map-set.ts';

export {
  CARD_COLUMN_NAMES,
  CARD_COLUMNS,
  packedCardsIntact,
  type PackedCards,
} from './card-pack.ts';
export {
  FIELD_HLC_COLUMN_NAMES,
  FIELD_HLC_COLUMNS,
  packedFieldHlcsIntact,
  type PackedFieldHlcs,
} from './field-hlc-pack.ts';
export {
  packedReviewsIntact,
  REVIEW_COLUMN_NAMES,
  REVIEW_COLUMNS,
  type PackedReviews,
} from './review-pack.ts';
export {
  isFullyPackedSnapshot,
  isPackedSnapshot,
  LOCAL_SNAPSHOT_FORMAT_VERSION,
  localSnapshotKeyOf,
  localSnapshotKeys,
  SERIALIZED_STATE_FORMAT_VERSION,
  snapshotIsNewerThanBuild,
  snapshotLacksDeckSettingsRecords,
  snapshotLacksMediaRecords,
  snapshotLacksStarterSeedRecords,
  snapshotNeedsLogReplay,
} from './snapshot-format.ts';

/**
 * Gives each media entry of a version 1 snapshot an add register at the newest register HLC the
 * snapshot holds (the notes that use a file are written after it, so the true add is no newer), and any removal newer than that still wins; only a removal
 * older than the snapshot but newer than the add (an offline device catching up) keeps the file
 * here, where a full replay would drop it. Keeping is the safe side: nothing a note uses is lost.
 */
function restoreMediaAddRecords(state: CollectionState): void {
  let newest: string | undefined;
  for (const h of state.fieldHlcs.values()) {
    if (newest === undefined || compareHlc(h, newest) > 0) newest = h;
  }
  if (newest === undefined) return;
  for (const hash of state.media.keys()) {
    const key = `media:${hash}:added`;
    if (!state.fieldHlcs.has(key)) state.fieldHlcs.set(key, newest);
  }
}

/**
 * Snapshots from before per-field media registers (D20) hold `tts_key` / `tts_lang_key` with no
 * `media:<hash>:<field>` register. Each gets the entry's add register: the key came from an add no
 * newer than that, so a late older add cannot overwrite it, and a removal older than the newest
 * add keeps it, which is what a full replay does whenever the newest add carried the key.
 *
 * This is an approximation, and no exact answer exists. A full replay sets the register to the
 * HLC T of the newest add of this hash that carried the field. The snapshot keeps neither the adds
 * nor T: only `media:<hash>:added` (the newest add, A >= T) and the `tts:key:<key>` index
 * register, which builds before D20 also moved on adds that merely inherited the key, so even when
 * it points at this hash it only lies somewhere between T and A. The value itself came from the last add *applied* (delivery order, the
 * bug D20 fixed), so it may not even be the key a full replay picks. Using A is deterministic (the
 * same snapshot always hydrates the same way) and differs from a full replay only when A > T,
 * that is, a newer add of the hash came without the key, and then only for an event that arrives
 * after hydration with an HLC between T and A:
 * - an older add carrying another key, which a full replay would let win, is ignored here;
 * - a removal, which a full replay would let drop the key while the newer add keeps the file,
 *   leaves the key here.
 * Both keep a key the device already had, so no audio is lost; a Check database rebuild from the
 * full event log converges. Finding T exactly would need the events below the snapshot watermark.
 */
function restoreMediaFieldRecords(state: CollectionState): void {
  for (const [hash, entry] of state.media) {
    const addedAt = state.fieldHlcs.get(`media:${hash}:added`);
    if (addedAt === undefined) continue;
    for (const f of ['tts_key', 'tts_lang_key'] as const) {
      const key = `media:${hash}:${f}`;
      if (entry[f] !== undefined && !state.fieldHlcs.has(key)) state.fieldHlcs.set(key, addedAt);
    }
  }
}

/**
 * Pure JS JSON-safe and structured-cloneable snapshot of `CollectionState`.
 * Zero `fflate` dependency so cold-start local snapshot hydration stays inside
 * the initial bundle budget (§8).
 */
export interface SerializedCollectionState extends SerializedStateBase {
  cards: Card[];
  fieldHlcs: Record<string, string>;
  reviewsByCard: Record<string, ReviewRecord[]>;
}

/** Format 7 local snapshot (reviews packed, cards and `fieldHlcs` plain). */
export interface PackedCollectionStateV7 extends SerializedStateBase {
  cards: Card[];
  fieldHlcs: Record<string, string>;
  packedReviews: PackedReviews;
}

/**
 * Format 8 local snapshot: reviews, cards and `fieldHlcs` packed into typed-array columns
 * (`review-pack.ts`, `card-pack.ts`, `field-hlc-pack.ts`). Structured-cloneable, not JSON-safe.
 */
export interface PackedCollectionState extends SerializedStateBase {
  packedReviews: PackedReviews;
  packedCards: PackedCards;
  packedFieldHlcs: PackedFieldHlcs;
}

/** What a device's snapshot may hold: format 8 fully packed, format 7 reviews-packed, or plain. */
export type LocalCollectionState =
  PackedCollectionState | PackedCollectionStateV7 | SerializedCollectionState;

/** All of a serialized state except its cards, `fieldHlcs`, and reviews. */
export interface SerializedStateBase {
  formatVersion: number;
  totalEvents: number;
  watermarks: Record<string, number>;
  noteTypes: NoteType[];
  layouts: Layout[];
  decks: Deck[];
  notes: Note[];
  /** Decks and notes a deck delete hides (format 6; absent before). */
  deletedDecks?: Deck[];
  deletedNotes?: Note[];
  undoneReviewIds: string[];
  deckFsrsParams: Record<string, DeckFSRSParamsVersion[]>;
  pages: Page[];
  courses: Course[];
  media: MediaEntry[];
  ttsMediaByKey?: Record<string, string>;
  ttsMediaByLangKey?: Record<string, string>;
  preferences: CollectionPreferences;
  unknownEvents: UnknownEvent[];
  noteArchivedState: Record<string, boolean>;
  pendingDeckPatches: Record<string, PendingDeckPatch>;
  pendingPagePatches: Record<string, PendingPagePatch>;
  /**
   * `[id, device, seq]` of each event counted in `totalEvents` that `watermarks` don't cover, by
   * id (absent when none). Hydration marks them applied, so such an event delivered again (past
   * the watermarks) is skipped, not counted twice. Older snapshots lack it.
   */
  seenEvents?: [id: string, device: string, seq: number][];
}

/** The applied events `watermarks` don't cover, by id (`SerializedCollectionState.seenEvents`). */
function seenEventsPast(
  state: CollectionState,
  watermarks: Readonly<Record<string, number>>,
): [string, string, number][] {
  const out: [string, string, number][] = [];
  forEachAppliedEvent(state, (id, device, seq) => {
    if (seq <= 0 || seq > (watermarks[device] ?? 0)) out.push([id, device, seq]);
  });
  return out.sort((a, b) => compareCodeUnits(a[0], b[0]));
}

/**
 * A snapshot's `seenEvents` as hydrated `appliedEventIds` / `appliedEventOrigins`, read
 * defensively (a synced snapshot comes from another device). A repeated id keeps its first entry.
 */
function readSeenEvents(
  raw: unknown,
): Pick<CollectionState, 'appliedEventIds' | 'appliedEventOrigins'> {
  const out: Pick<CollectionState, 'appliedEventIds' | 'appliedEventOrigins'> = {
    appliedEventIds: new Set(),
    appliedEventOrigins: new Map(),
  };
  if (!Array.isArray(raw)) return out;
  for (const entry of raw as unknown[]) {
    if (!Array.isArray(entry)) continue;
    const [id, device, seq] = entry as unknown[];
    if (typeof id !== 'string' || typeof device !== 'string') continue;
    if (typeof seq !== 'number' || !Number.isFinite(seq)) continue;
    markEventApplied(out, id, device, seq);
  }
  return out;
}

function cloneJsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sortedById<T extends { id: string }>(map: ReadonlyMap<string, T>): T[] {
  return sortIfNeeded([...map.values()], (a, b) => compareCodeUnits(a.id, b.id));
}

function cloneDeck(d: Deck): Deck {
  return {
    ...d,
    settings: {
      ...d.settings,
      ...(d.settings.enabled_layout_ids !== undefined
        ? { enabled_layout_ids: [...d.settings.enabled_layout_ids] }
        : {}),
    },
    ...(d.source !== undefined ? { source: { ...d.source } } : {}),
  };
}

function cloneNote(n: Note): Note {
  return { ...n, fields: { ...n.fields }, tags: [...n.tags], provenance: { ...n.provenance } };
}

/** Clones `items` into a map by id. */
function mapById<T extends { id: string }>(items: readonly T[], clone: (item: T) => T) {
  return new Map(items.map((item) => [item.id, clone(item)]));
}

export interface SerializeOptions {
  seenEvents?: boolean;
  /**
   * Lends the state's own notes, cards and reviews instead of copying them (P6), for a caller that
   * reads the result at once and neither changes nor keeps it: `JSON.stringify`, or
   * `deserializeCollectionState` without `owned`, which copies them itself.
   */
  shallow?: boolean;
}

/**
 * Deterministically serializes `CollectionState` into a plain JSON-safe object.
 * Merges `state.snapshotWatermarks` with `watermarks` (taking max per device).
 *
 * `seenEvents: false` leaves out `SerializedCollectionState.seenEvents`, for a copy that is never
 * hydrated as a starting point that later events are applied to (a backup, Check's comparison):
 * without watermarks it would list every event applied since boot.
 */
export function serializeCollectionState(
  state: CollectionState,
  watermarks: Record<string, number> = {},
  options: SerializeOptions = {},
): SerializedCollectionState {
  const reviewsByCard: Record<string, ReviewRecord[]> = {};
  const reviewCardIds = sortIfNeeded([...state.reviewsByCard.keys()], compareCodeUnits);
  for (const cardId of reviewCardIds) {
    const list = options.shallow
      ? state.reviewsByCard.peek(cardId)
      : state.reviewsByCard.copyOf(cardId);
    if (list && list.length > 0) {
      reviewsByCard[cardId] = list;
    }
  }
  const cards = sortedById(state.cards).map((c) =>
    options.shallow ? c : { ...c, schedule: { ...c.schedule } },
  );
  const fieldHlcs = sortedRecord(state.fieldHlcs);
  return serializeBase(state, watermarks, options, { cards, fieldHlcs, reviewsByCard });
}

/**
 * `serializeCollectionState` with reviews, cards and `fieldHlcs` packed (local snapshot format 8):
 * what this device stores as its local snapshot. Reviews of cards nothing read since hydration are
 * copied as packed, not re-encoded.
 */
export function serializeLocalSnapshot(
  state: CollectionState,
  watermarks: Record<string, number> = {},
): PackedCollectionState {
  return serializeBase(
    state,
    watermarks,
    {},
    {
      packedReviews: packReviews(state.reviewsByCard),
      packedCards: packCards(state.cards),
      packedFieldHlcs: packFieldHlcs(state.fieldHlcs),
    },
  );
}

/** `map` as an object with sorted keys, each value through `copy`; undefined ones are left out. */
function sortedRecord<V, R = V>(
  map: ReadonlyMap<string, V>,
  copy: (value: V) => R | undefined = (value) => value as unknown as R,
): Record<string, R> {
  const out: Record<string, R> = {};
  for (const key of sortIfNeeded([...map.keys()], compareCodeUnits)) {
    const value = map.get(key);
    const copied = value === undefined ? undefined : copy(value);
    if (copied !== undefined) out[key] = copied;
  }
  return out;
}

/** `fields` with sorted keys, each value through `copy`. */
function sortedFields<V, R>(
  fields: Readonly<Record<string, V>>,
  copy: (value: V | undefined) => R,
): Record<string, R> {
  return Object.fromEntries(
    Object.keys(fields)
      .sort(compareCodeUnits)
      .map((key) => [key, copy(fields[key])]),
  );
}

/** The highest seq of each device in either, sorted by device. */
function mergeWatermarks(
  held: ReadonlyMap<string, number>,
  given: Readonly<Record<string, number>>,
): Record<string, number> {
  const merged = new Map([...held].filter(([, seq]) => seq > 0));
  for (const [dev, seq] of Object.entries(given)) {
    if (seq > 0) merged.set(dev, Math.max(merged.get(dev) ?? 0, seq));
  }
  return sortedRecord(merged);
}

function cloneFsrsVersions(
  list: readonly DeckFSRSParamsVersion[],
): DeckFSRSParamsVersion[] | undefined {
  if (list.length === 0) return undefined;
  return list.map((v) => ({
    ...v,
    params: { ...v.params, ...(v.params.w !== undefined ? { w: [...v.params.w] } : {}) },
  }));
}

function clonePendingDeckPatch(patch: PendingDeckPatch): PendingDeckPatch {
  const { settings, source } = patch;
  return {
    ...patch,
    settings: {
      ...settings,
      ...(settings.enabled_layout_ids !== undefined
        ? { enabled_layout_ids: [...settings.enabled_layout_ids] }
        : {}),
    },
    ...(source !== undefined ? { source: { ...source } } : {}),
  };
}

function clonePendingPagePatch(patch: PendingPagePatch): PendingPagePatch {
  return { ...patch, ...(patch.source !== undefined ? { source: { ...patch.source } } : {}) };
}

function serializeBase<R extends object>(
  state: CollectionState,
  watermarks: Record<string, number>,
  options: SerializeOptions,
  payload: R,
): SerializedStateBase & R {
  const sortedWatermarks = mergeWatermarks(state.snapshotWatermarks, watermarks);

  const noteTypes = sortedById(state.noteTypes).map((nt) => ({
    ...nt,
    fields: nt.fields.map((f) => ({ ...f })),
  }));

  const layouts = sortedById(state.layouts).map((l) => ({
    ...l,
    front_fields: [...l.front_fields],
    reveal_steps: l.reveal_steps.map((s) => [...s]),
  }));

  const decks = sortedById(state.decks).map(cloneDeck);
  const notes = sortedById(state.notes).map((n) => (options.shallow ? n : cloneNote(n)));
  const deletedDecks = sortedById(state.deletedDecks).map(cloneDeck);
  const deletedNotes = sortedById(state.deletedNotes).map((n) =>
    options.shallow ? n : cloneNote(n),
  );

  const undoneReviewIds = sortIfNeeded([...state.undoneReviewIds], compareCodeUnits);

  const deckFsrsParams = sortedRecord(state.deckFsrsParams, cloneFsrsVersions);

  const pages = sortedById(state.pages).map((p) => ({
    ...p,
    tags: [...p.tags],
    ...(p.source !== undefined ? { source: { ...p.source } } : {}),
  }));

  const courses = sortedById(state.courses).map((c) => ({
    ...c,
    items: c.items.map((item) => ({ ...item })),
  }));

  const media = sortIfNeeded([...state.media.values()], (a, b) =>
    compareCodeUnits(a.hash, b.hash),
  ).map((m) => ({ ...m }));

  const ttsMediaByKey = sortedRecord(state.ttsMediaByKey);
  const ttsMediaByLangKey = sortedRecord(state.ttsMediaByLangKey);
  const noteArchivedState = sortedRecord(state.noteArchivedState);
  const pendingDeckPatches = sortedRecord(state.pendingDeckPatches, clonePendingDeckPatch);
  const pendingPagePatches = sortedRecord(state.pendingPagePatches, clonePendingPagePatch);

  const { tts_voices, drawing_modes, languages } = state.preferences;

  const seenEvents = options.seenEvents === false ? [] : seenEventsPast(state, sortedWatermarks);

  return {
    formatVersion: SERIALIZED_STATE_FORMAT_VERSION,
    totalEvents: getTotalAppliedEventCount(state),
    watermarks: sortedWatermarks,
    noteTypes,
    layouts,
    decks,
    notes,
    ...(deletedDecks.length > 0 ? { deletedDecks } : {}),
    ...(deletedNotes.length > 0 ? { deletedNotes } : {}),
    ...payload,
    undoneReviewIds,
    deckFsrsParams,
    pages,
    courses,
    media,
    ...(Object.keys(ttsMediaByKey).length > 0 ? { ttsMediaByKey } : {}),
    ...(Object.keys(ttsMediaByLangKey).length > 0 ? { ttsMediaByLangKey } : {}),
    preferences: {
      ...state.preferences,
      ...(tts_voices ? { tts_voices: sortedFields(tts_voices, (v) => v ?? '') } : {}),
      ...(drawing_modes ? { drawing_modes: sortedFields(drawing_modes, (v) => v ?? 'off') } : {}),
      ...(languages ? { languages: sortedFields(languages, (v) => v === true) } : {}),
    },
    unknownEvents: state.unknownEvents.map((ev) => cloneJsonValue(ev)),
    noteArchivedState,
    pendingDeckPatches,
    pendingPagePatches,
    ...(seenEvents.length > 0 ? { seenEvents } : {}),
  };
}

export interface DeserializeOptions {
  /**
   * The caller owns `serialized`: a fresh copy nothing else holds or will hydrate again (a
   * storage read, a worker message). The state then takes its notes, cards and reviews as they
   * are instead of copying them, and later edits change `serialized` too. Leave it off for any
   * object that may hydrate twice (a backup read returns both, a storage stub hands out one).
   */
  owned?: boolean;
}

/** The review log and review index of `serialized`; packed reviews stay packed until read. */
function hydrateReviews(
  serialized: LocalCollectionState,
  owned: boolean,
): Pick<CollectionState, 'reviewsByCard' | 'reviewIdToCardId'> {
  const packed = isPackedSnapshot(serialized) ? serialized.packedReviews : undefined;
  const rows = packed && new PackedReviewRows(packed);
  const reviewsByCard = new ReviewLog(rows);
  const reviewIdToCardId = rows ? new PackedReviewIndex(rows) : new Map<string, string>();
  const add = (cardId: string, list: ReviewRecord[]) => {
    if (owned) reviewsByCard.set(cardId, list);
    for (const r of owned ? list : reviewsByCard.setCopy(cardId, list)) {
      reviewIdToCardId.set(r.review_id, cardId);
    }
  };
  // The few lists a packed snapshot keeps as they were take their card's place in the log.
  for (const [card, list] of packed?.raw ?? []) add(packed?.cardIds[card] ?? '', list);
  const plain = isPackedSnapshot(serialized) ? {} : serialized.reviewsByCard;
  for (const cardId in plain) {
    if (!Object.hasOwn(plain, cardId)) continue;
    const list = plain[cardId];
    if (list) add(cardId, list);
  }
  return { reviewsByCard, reviewIdToCardId };
}

/**
 * Hydrates a `CollectionState` from a serialized one, plain or packed, in a single O(N) pass
 * with zero FSRS recalculation, rebuilding all secondary indexes deterministically.
 */
export function deserializeCollectionState(
  serialized: LocalCollectionState,
  { owned = false }: DeserializeOptions = {},
): CollectionState {
  const noteTypes = new Map<string, NoteType>();
  for (const nt of serialized.noteTypes) {
    noteTypes.set(nt.id, { ...nt, fields: nt.fields.map((f) => ({ ...f })) });
  }

  const layouts = new Map<string, Layout>();
  for (const l of serialized.layouts) {
    layouts.set(l.id, {
      ...l,
      front_fields: [...l.front_fields],
      reveal_steps: l.reveal_steps.map((s) => [...s]),
    });
  }

  const decks = mapById(serialized.decks, cloneDeck);
  const noteOf = owned ? (n: Note) => n : cloneNote;
  const notes = new Map<string, Note>();
  const noteIdsByDeck = new Map<string, Set<string>>();
  for (const n of serialized.notes) {
    notes.set(n.id, noteOf(n));
    addToMapSet(noteIdsByDeck, n.deck_id, n.id);
  }
  const deletedDecks = mapById(serialized.deletedDecks ?? [], cloneDeck);
  const deletedNotes = mapById(serialized.deletedNotes ?? [], noteOf);

  const cards = new Map<string, Card>();
  const cardIdsByNote = new Map<string, Set<string>>();
  const cardIdsByDeck = new Map<string, Set<string>>();
  const addCard = (card: Card) => {
    cards.set(card.id, card);
    addToMapSet(cardIdsByNote, card.note_id, card.id);
    addToMapSet(cardIdsByDeck, card.deck_id, card.id);
  };
  if (isFullyPackedSnapshot(serialized)) {
    forEachUnpackedCard(serialized.packedCards, owned, addCard);
  } else {
    for (const c of serialized.cards) {
      addCard(owned ? c : { ...c, schedule: { ...c.schedule } });
    }
  }

  const { reviewsByCard, reviewIdToCardId } = hydrateReviews(serialized, owned);

  const undoneReviewIds = new Set<string>(serialized.undoneReviewIds);

  const deckFsrsParams = new Map<string, DeckFSRSParamsVersion[]>();
  for (const [deckId, list] of Object.entries(serialized.deckFsrsParams)) {
    deckFsrsParams.set(
      deckId,
      list.map((v) => ({
        ...v,
        params: {
          ...v.params,
          ...(v.params.w !== undefined ? { w: [...v.params.w] } : {}),
        },
      })),
    );
  }

  const pages = new Map<string, Page>();
  for (const p of serialized.pages) {
    pages.set(p.id, {
      ...p,
      tags: [...p.tags],
      ...(p.source !== undefined ? { source: { ...p.source } } : {}),
    });
  }

  const courses = new Map<string, Course>();
  for (const c of serialized.courses) {
    courses.set(c.id, {
      ...c,
      items: c.items.map((item) => ({ ...item })),
    });
  }

  const media = new Map<string, MediaEntry>();
  const ttsMediaByKey = new Map<string, string>();
  const ttsMediaByLangKey = new Map<string, string>();
  for (const m of serialized.media) {
    const normHash = m.hash.toLowerCase();
    const entry: MediaEntry = { ...m, hash: normHash };
    media.set(normHash, entry);
    if (entry.tts_key) {
      ttsMediaByKey.set(entry.tts_key, normHash);
    }
    if (entry.tts_lang_key) {
      ttsMediaByLangKey.set(entry.tts_lang_key, normHash);
    }
  }
  if (serialized.ttsMediaByKey) {
    for (const [k, v] of Object.entries(serialized.ttsMediaByKey)) {
      ttsMediaByKey.set(k, v.toLowerCase());
    }
  }
  if (serialized.ttsMediaByLangKey) {
    for (const [k, v] of Object.entries(serialized.ttsMediaByLangKey)) {
      ttsMediaByLangKey.set(k, v.toLowerCase());
    }
  }

  // Populate `fieldHlcs` and the `tagAdd` index in one pass without allocating an `Object.entries`
  // tuple array (100k+ entries on a 20k-card collection).
  const fieldHlcs = new RegisterMap();
  const prebuiltTagAdds = new Map<string, Set<string>>();
  const addFieldHlc = (k: string, v: string) => {
    fieldHlcs.set(k, v);
    const parsedTagAdd = parseTagAddKey(k);
    if (parsedTagAdd) addToMapSet(prebuiltTagAdds, parsedTagAdd.noteId, parsedTagAdd.tag);
  };
  if (isFullyPackedSnapshot(serialized)) {
    forEachUnpackedFieldHlc(serialized.packedFieldHlcs, addFieldHlc);
  } else {
    const rawFieldHlcs = serialized.fieldHlcs;
    for (const k in rawFieldHlcs) {
      if (!Object.hasOwn(rawFieldHlcs, k)) continue;
      const v = rawFieldHlcs[k];
      if (v !== undefined) addFieldHlc(k, v);
    }
  }
  // Snapshots from builds that predate card suspension carry those events as unknown. The folds
  // only read them; the ones still unknown afterwards are copied below (once, after every fold).
  const unknownEvents =
    serialized.unknownEvents.length > 0
      ? foldSuspensionEventsFromUnknown(fieldHlcs, serialized.unknownEvents)
      : [];
  const noteArchivedState = new Map<string, boolean>();
  const rawArchived = serialized.noteArchivedState;
  for (const k in rawArchived) {
    if (!Object.hasOwn(rawArchived, k)) continue;
    const v = rawArchived[k];
    if (v !== undefined) noteArchivedState.set(k, v);
  }

  const pendingDeckPatches = new Map<string, PendingDeckPatch>();
  for (const [deckId, patch] of Object.entries(serialized.pendingDeckPatches)) {
    pendingDeckPatches.set(deckId, {
      ...patch,
      settings: {
        ...patch.settings,
        ...(patch.settings.enabled_layout_ids !== undefined
          ? { enabled_layout_ids: [...patch.settings.enabled_layout_ids] }
          : {}),
      },
      ...(patch.source !== undefined ? { source: { ...patch.source } } : {}),
    });
  }

  const pendingPagePatches = new Map<string, PendingPagePatch>();
  for (const [pageId, patch] of Object.entries(serialized.pendingPagePatches)) {
    pendingPagePatches.set(pageId, {
      ...patch,
      ...(patch.source !== undefined ? { source: { ...patch.source } } : {}),
    });
  }

  const snapshotWatermarks = new Map<string, number>();
  for (const [dev, seq] of Object.entries(serialized.watermarks)) {
    if (typeof seq === 'number' && seq > 0) {
      snapshotWatermarks.set(dev, seq);
    }
  }

  // Counted in `totalEvents` already: kept as applied, and left out of the total once more
  // (`snapshotSeenEventCount`).
  const seenEvents = readSeenEvents(serialized.seenEvents);

  const state: CollectionState = {
    noteTypes,
    layouts,
    decks,
    notes,
    deletedDecks,
    deletedNotes,
    cards,
    reviewsByCard,
    undoneReviewIds,
    deckFsrsParams,
    pages,
    courses,
    media,
    preferences: {
      ...serialized.preferences,
      ...(serialized.preferences.tts_voices !== undefined
        ? { tts_voices: { ...serialized.preferences.tts_voices } }
        : {}),
      ...(serialized.preferences.drawing_modes !== undefined
        ? { drawing_modes: { ...serialized.preferences.drawing_modes } }
        : {}),
      ...(serialized.preferences.languages !== undefined
        ? { languages: { ...serialized.preferences.languages } }
        : {}),
    },
    unknownEvents,
    fieldHlcs,
    noteArchivedState,
    pendingDeckPatches,
    pendingPagePatches,
    appliedEventIds: seenEvents.appliedEventIds,
    appliedEventOrigins: seenEvents.appliedEventOrigins,
    cardIdsByNote,
    cardIdsByDeck,
    noteIdsByDeck,
    reviewIdToCardId,
    ttsMediaByKey,
    ttsMediaByLangKey,
    snapshotWatermarks,
    snapshotEventCount: serialized.totalEvents,
    snapshotSeenEventCount: seenEvents.appliedEventIds.size,
  };
  seedTagAddIndex(state, prebuiltTagAdds);
  // Before folding removals: a version 1 snapshot has no add registers for its media.
  if (serialized.formatVersion < 2) restoreMediaAddRecords(state);
  restoreMediaFieldRecords(state);
  // Before #146 a `DeckCreated`'s settings shared the settings register with changes.
  if (serialized.formatVersion < 3) restoreDeckCreateSettingsRecords(state);
  // Snapshots from builds that predate `NoteTagsAdded` carry those events as unknown.
  // The retained events are copies: the same serialized snapshot can hydrate twice (a backup read
  // returns both, a storage stub hands out one object), and no live state may alias it.
  if (unknownEvents.length > 0) {
    state.unknownEvents = foldMediaRemovedFromUnknown(
      state,
      foldSourceUnlinkedFromUnknown(state, foldTagAddEventsFromUnknown(state, unknownEvents)),
    ).map((ev) => cloneJsonValue(ev));
  }
  // ...and those that hydrated a newer snapshot keep the add registers but may have rewritten
  // `note.tags` without the adds: re-derive every such note so hydration equals a full replay.
  if (prebuiltTagAdds.size > 0) canonicalizeAllTagAddNotes(state);
  // ...and those that predate `StarterNoteUpgraded` kept it but still show the old starter text.
  if (state.unknownEvents.length > 0) {
    canonicalizeAllStarterUpgradeNotes(state);
  }
  // Snapshots from builds that predate optional cards derived every card of a rule layout.
  canonicalizeOptionalCards(state);
  // ...and those that predate `DeckDeleted` kept it, with all it covers still shown.
  if (state.unknownEvents.length > 0) {
    applyDeckDeletesFromUnknown(state);
  }
  return state;
}
