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
import { isPackedSnapshot, SERIALIZED_STATE_FORMAT_VERSION } from './snapshot-format.ts';
import type { UnknownEvent } from './types.ts';
import { compareCodeUnits } from '../compare.ts';
import { addToMapSet } from '../map-set.ts';

export { packedReviewsIntact, REVIEW_COLUMNS, type PackedReviews } from './review-pack.ts';
export {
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
  reviewsByCard: Record<string, ReviewRecord[]>;
}

/**
 * The snapshot a device stores for itself and hands its replay worker: the same state with its
 * reviews packed (`review-pack.ts`). Structured-cloneable, not JSON-safe: it holds typed arrays.
 */
export interface PackedCollectionState extends SerializedStateBase {
  packedReviews: PackedReviews;
}

/** What a device's snapshot may hold: this build's packed form, or an older build's plain one. */
export type LocalCollectionState = PackedCollectionState | SerializedCollectionState;

/** All of a serialized state but its reviews. */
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
  cards: Card[];
  undoneReviewIds: string[];
  deckFsrsParams: Record<string, DeckFSRSParamsVersion[]>;
  pages: Page[];
  courses: Course[];
  media: MediaEntry[];
  ttsMediaByKey?: Record<string, string>;
  ttsMediaByLangKey?: Record<string, string>;
  preferences: CollectionPreferences;
  unknownEvents: UnknownEvent[];
  fieldHlcs: Record<string, string>;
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
  return [...map.values()].sort((a, b) => compareCodeUnits(a.id, b.id));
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
  options: { seenEvents?: boolean } = {},
): SerializedCollectionState {
  const reviewsByCard: Record<string, ReviewRecord[]> = {};
  for (const cardId of [...state.reviewsByCard.keys()].sort(compareCodeUnits)) {
    const list = state.reviewsByCard.copyOf(cardId);
    if (list && list.length > 0) {
      reviewsByCard[cardId] = list;
    }
  }
  return serializeWithReviews(state, watermarks, options, { reviewsByCard });
}

/**
 * `serializeCollectionState` with the reviews packed: what this device stores as its local
 * snapshot. Reviews of cards nothing read since hydration are copied as packed, not encoded.
 */
export function serializeLocalSnapshot(
  state: CollectionState,
  watermarks: Record<string, number> = {},
): PackedCollectionState {
  return serializeWithReviews(
    state,
    watermarks,
    {},
    { packedReviews: packReviews(state.reviewsByCard) },
  );
}

function serializeWithReviews<R extends object>(
  state: CollectionState,
  watermarks: Record<string, number>,
  options: { seenEvents?: boolean },
  reviews: R,
): SerializedStateBase & R {
  const mergedWatermarks: Record<string, number> = {};
  for (const [dev, seq] of state.snapshotWatermarks.entries()) {
    if (seq > 0) mergedWatermarks[dev] = seq;
  }
  for (const [dev, seq] of Object.entries(watermarks)) {
    if (seq > 0) {
      mergedWatermarks[dev] = Math.max(mergedWatermarks[dev] ?? 0, seq);
    }
  }

  const sortedWatermarks: Record<string, number> = {};
  for (const dev of Object.keys(mergedWatermarks).sort(compareCodeUnits)) {
    const val = mergedWatermarks[dev];
    if (val !== undefined) sortedWatermarks[dev] = val;
  }

  const noteTypes = [...state.noteTypes.values()]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .map((nt) => ({ ...nt, fields: nt.fields.map((f) => ({ ...f })) }));

  const layouts = [...state.layouts.values()]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .map((l) => ({
      ...l,
      front_fields: [...l.front_fields],
      reveal_steps: l.reveal_steps.map((s) => [...s]),
    }));

  const decks = sortedById(state.decks).map(cloneDeck);
  const notes = sortedById(state.notes).map(cloneNote);
  const deletedDecks = sortedById(state.deletedDecks).map(cloneDeck);
  const deletedNotes = sortedById(state.deletedNotes).map(cloneNote);

  const cards = [...state.cards.values()]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .map((c) => ({
      ...c,
      schedule: { ...c.schedule },
    }));

  const undoneReviewIds = [...state.undoneReviewIds].sort(compareCodeUnits);

  const deckFsrsParams: Record<string, DeckFSRSParamsVersion[]> = {};
  for (const deckId of [...state.deckFsrsParams.keys()].sort(compareCodeUnits)) {
    const list = state.deckFsrsParams.get(deckId);
    if (list && list.length > 0) {
      deckFsrsParams[deckId] = list.map((v) => ({
        ...v,
        params: {
          ...v.params,
          ...(v.params.w !== undefined ? { w: [...v.params.w] } : {}),
        },
      }));
    }
  }

  const pages = [...state.pages.values()]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .map((p) => ({
      ...p,
      tags: [...p.tags],
      ...(p.source !== undefined ? { source: { ...p.source } } : {}),
    }));

  const courses = [...state.courses.values()]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .map((c) => ({
      ...c,
      items: c.items.map((item) => ({ ...item })),
    }));

  const media = [...state.media.values()]
    .sort((a, b) => compareCodeUnits(a.hash, b.hash))
    .map((m) => ({ ...m }));

  const ttsMediaByKey: Record<string, string> = {};
  for (const k of [...state.ttsMediaByKey.keys()].sort(compareCodeUnits)) {
    const v = state.ttsMediaByKey.get(k);
    if (v !== undefined) ttsMediaByKey[k] = v;
  }

  const ttsMediaByLangKey: Record<string, string> = {};
  for (const k of [...state.ttsMediaByLangKey.keys()].sort(compareCodeUnits)) {
    const v = state.ttsMediaByLangKey.get(k);
    if (v !== undefined) ttsMediaByLangKey[k] = v;
  }

  const fieldHlcs: Record<string, string> = {};
  for (const k of [...state.fieldHlcs.keys()].sort(compareCodeUnits)) {
    const v = state.fieldHlcs.get(k);
    if (v !== undefined) fieldHlcs[k] = v;
  }

  const noteArchivedState: Record<string, boolean> = {};
  for (const k of [...state.noteArchivedState.keys()].sort(compareCodeUnits)) {
    const v = state.noteArchivedState.get(k);
    if (v !== undefined) noteArchivedState[k] = v;
  }

  const pendingDeckPatches: Record<string, PendingDeckPatch> = {};
  for (const k of [...state.pendingDeckPatches.keys()].sort(compareCodeUnits)) {
    const v = state.pendingDeckPatches.get(k);
    if (v !== undefined) {
      pendingDeckPatches[k] = {
        ...v,
        settings: {
          ...v.settings,
          ...(v.settings.enabled_layout_ids !== undefined
            ? { enabled_layout_ids: [...v.settings.enabled_layout_ids] }
            : {}),
        },
        ...(v.source !== undefined ? { source: { ...v.source } } : {}),
      };
    }
  }

  const pendingPagePatches: Record<string, PendingPagePatch> = {};
  for (const k of [...state.pendingPagePatches.keys()].sort(compareCodeUnits)) {
    const v = state.pendingPagePatches.get(k);
    if (v !== undefined) {
      pendingPagePatches[k] = {
        ...v,
        ...(v.source !== undefined ? { source: { ...v.source } } : {}),
      };
    }
  }

  const sortedTtsVoices = state.preferences.tts_voices
    ? Object.fromEntries(
        Object.keys(state.preferences.tts_voices)
          .sort(compareCodeUnits)
          .map((k) => [k, state.preferences.tts_voices?.[k] ?? '']),
      )
    : undefined;

  const sortedDrawingModes = state.preferences.drawing_modes
    ? Object.fromEntries(
        Object.keys(state.preferences.drawing_modes)
          .sort(compareCodeUnits)
          .map((k) => [k, state.preferences.drawing_modes?.[k] ?? 'off']),
      )
    : undefined;

  const sortedLanguages = state.preferences.languages
    ? Object.fromEntries(
        Object.keys(state.preferences.languages)
          .sort(compareCodeUnits)
          .map((k) => [k, state.preferences.languages?.[k] === true]),
      )
    : undefined;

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
    cards,
    ...reviews,
    undoneReviewIds,
    deckFsrsParams,
    pages,
    courses,
    media,
    ...(Object.keys(ttsMediaByKey).length > 0 ? { ttsMediaByKey } : {}),
    ...(Object.keys(ttsMediaByLangKey).length > 0 ? { ttsMediaByLangKey } : {}),
    preferences: {
      ...state.preferences,
      ...(sortedTtsVoices !== undefined ? { tts_voices: sortedTtsVoices } : {}),
      ...(sortedDrawingModes !== undefined ? { drawing_modes: sortedDrawingModes } : {}),
      ...(sortedLanguages !== undefined ? { languages: sortedLanguages } : {}),
    },
    unknownEvents: state.unknownEvents.map((ev) => cloneJsonValue(ev)),
    fieldHlcs,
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
  for (const c of serialized.cards) {
    cards.set(c.id, owned ? c : { ...c, schedule: { ...c.schedule } });
    addToMapSet(cardIdsByNote, c.note_id, c.id);
    addToMapSet(cardIdsByDeck, c.deck_id, c.id);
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
  const rawFieldHlcs = serialized.fieldHlcs;
  for (const k in rawFieldHlcs) {
    if (!Object.hasOwn(rawFieldHlcs, k)) continue;
    const v = rawFieldHlcs[k];
    if (v === undefined) continue;
    fieldHlcs.set(k, v);
    const parsedTagAdd = parseTagAddKey(k);
    if (parsedTagAdd) addToMapSet(prebuiltTagAdds, parsedTagAdd.noteId, parsedTagAdd.tag);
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
