import { compareHlc } from '../hlc.ts';
import { deriveCardId } from '../ids.ts';
import { removeFromMapSet } from '../map-set.ts';
import { DEFAULT_DECK_SETTINGS, type Deck, type DeckSettings, type Note } from '../model/types.ts';
import {
  copyDeckSetting,
  DECK_SETTING_KEYS,
  getOrCreatePendingDeckPatch,
  getVariantsForNoteLayout,
  type ApplyMutationCollector,
  type CollectionState,
  type PendingDeckPatch,
} from './replay.ts';
import { setDeckDeleteReplay } from './deck-tombstone.ts';
import { applyStarterNoteUpgrades } from './starter-upgrades.ts';
import { canonicalizeNoteTags } from './tag-adds.ts';
import type { FlashEvent, KnownEvent } from './types.ts';

/**
 * `DeckDeleted { deck_id }`: deletes a deck, its notes, cards and review history on every device.
 *
 * Every rule below reads only `fieldHlcs` registers, so the snapshot shape is unchanged and any
 * delivery order, duplicate or chunking ends in the same state:
 *
 * - `deck:<id>:deleted` = max HLC of every `DeckDeleted` of the deck: its tombstone `T`.
 * - Every note that is in the deck when `T` rises, or that lands in it later, gets the floor
 *   `note:<id>:floor` = `T` (once its batch is in), and every card id it can derive gets
 *   `card:<id>:floor` = `T`. Floors the previous tombstone set rise with it.
 * - Every register of the deck, of a floored note or of a floored card older than its tombstone
 *   or floor is removed, and so are the floored cards' reviews older than the floor. A note keeps
 *   only the values whose register survived; with no field, header or seed register left, it is
 *   gone. The deck survives only when a `DeckCreated` newer than `T` wrote its note type; its
 *   surviving changes otherwise wait in its pending patch, as for any change before a create.
 * - From then on an event older than the deck's tombstone (deck events, deck source links) or the
 *   note's or card's floor (note and card events) is dropped. A dropped `DeckCreated` still folds
 *   its `created_at`, which keeps the earliest of every create, so it converges too.
 * - The same holds for events kept in `unknownEvents` (deck descriptions, grouping, language
 *   offers, starter records, practice answers, and types a newer build added): one whose payload
 *   names a deck (`deck_id`), note (`note_id`) or card (`card_id`) and is older than its tombstone
 *   or floor is removed by the purge, or dropped when it arrives later. The folds that read them
 *   need no rule of their own, and nothing of the deck is left in the state, only in the raw log.
 *
 * A floor never comes down, so a note moved into a deck id after that deck was deleted also loses
 * what predates the delete.
 *
 * Replay reaches this module through the slot in `deck-tombstone.ts`, so it stays out of the
 * initial study-screen chunk (§8). Until {@link installDeckPurge} runs, a delete waits in
 * `unknownEvents` for the next snapshot hydration.
 */

/** What one batch purges once its events are in (see {@link purgeDeletedDecks}). */
export interface DeckPurgeWork {
  /** Decks whose tombstone rose in this batch -> their tombstone before it. */
  decks: Map<string, string | undefined>;
  /** Notes an event placed in a deleted deck whose floor is below its tombstone. */
  notes: Set<string>;
}

export function createDeckPurgeWork(): DeckPurgeWork {
  return { decks: new Map(), notes: new Set() };
}

/** The work of the batch replay is applying (replay is synchronous and never nests). */
let batch = createDeckPurgeWork();

/** Lets replay drop, delete and purge. Every path that can bring a `DeckDeleted` in calls it first. */
export function installDeckPurge(): void {
  setDeckDeleteReplay({
    drop: droppedByDeckDelete,
    dropRetained: retainedBeforeDelete,
    apply: (state, deckId, hlc, collector) =>
      applyDeckDeleted(state, deckId, hlc, batch, collector),
    purge: (state, dirtyDecks, dirtyNotes, collector) => {
      const work = batch;
      batch = createDeckPurgeWork();
      // Every note the batch wrote is dirty: those now in a deleted deck get its floor.
      for (const noteId of dirtyNotes) if (noteNeedsFloor(state, noteId)) work.notes.add(noteId);
      purgeDeletedDecks(state, work, dirtyDecks, dirtyNotes, collector);
    },
  });
}

/** True when replay must drop `event`: it is older than its deck's tombstone or its note's or card's floor. */
function droppedByDeckDelete(
  state: CollectionState,
  event: KnownEvent,
  collector?: ApplyMutationCollector,
): boolean {
  const p = event.payload as unknown as Partial<Record<string, string>>;
  switch (event.type) {
    case 'DeckCreated':
      if (!isBeforeDeckDelete(state, event.payload.deck_id, event.hlc)) return false;
      foldDeletedDeckCreatedAt(state, event.payload, collector);
      return true;
    case 'DeckSettingsChanged':
    case 'DeckFSRSParamsChanged':
      return isBeforeDeckDelete(state, p['deck_id'] as string, event.hlc);
    case 'SourceLinked':
    case 'SourceUnlinked':
      return (
        p['target_kind'] === 'deck' &&
        isBeforeDeckDelete(state, p['target_id'] as string, event.hlc)
      );
    case 'NoteUpserted':
    case 'NoteArchived':
    case 'NoteRestored':
    case 'NoteTagsAdded':
      return isBelow(state, `note:${p['note_id'] as string}:floor`, event.hlc);
    case 'ReviewRecorded':
    case 'CardSuspended':
    case 'CardUnsuspended':
      return isBeforeCardFloor(state, p['card_id'] as string, event.hlc);
    default:
      return false;
  }
}

export function deckTombstoneKey(deckId: string): string {
  return `deck:${deckId}:deleted`;
}

/** True when register `key` exists and `hlc` is older than it. */
function isBelow(state: CollectionState, key: string, hlc: string): boolean {
  const floor = state.fieldHlcs.get(key);
  return floor !== undefined && compareHlc(hlc, floor) < 0;
}

/** True when an event stamped `hlc` was written to the deck before its latest delete. */
export function isBeforeDeckDelete(state: CollectionState, deckId: string, hlc: string): boolean {
  return isBelow(state, deckTombstoneKey(deckId), hlc);
}

/** True when an event stamped `hlc` was written to the card before its deck's delete. */
export function isBeforeCardFloor(state: CollectionState, cardId: string, hlc: string): boolean {
  return isBelow(state, `card:${cardId}:floor`, hlc);
}

/**
 * True when a retained event names a deck, note or card and is older than its tombstone or floor.
 * A retained delete is never dropped: hydration applies it.
 */
function retainedBeforeDelete(state: CollectionState, event: FlashEvent): boolean {
  if (event.type === 'DeckDeleted' || typeof event.hlc !== 'string') return false;
  const p = event.payload as Record<string, unknown> | null;
  if (p === null || typeof p !== 'object') return false;
  const { deck_id: deckId, note_id: noteId, card_id: cardId } = p;
  return (
    (typeof deckId === 'string' && isBeforeDeckDelete(state, deckId, event.hlc)) ||
    (typeof noteId === 'string' && isBelow(state, `note:${noteId}:floor`, event.hlc)) ||
    (typeof cardId === 'string' && isBeforeCardFloor(state, cardId, event.hlc))
  );
}

/** Removes the retained events the purge left below a tombstone or floor (see the module doc). */
function pruneRetained(state: CollectionState): void {
  const keep = state.unknownEvents.filter((ev) => !retainedBeforeDelete(state, ev));
  // A new array, so the folds memoized on the old one read it again.
  if (keep.length < state.unknownEvents.length) state.unknownEvents = keep;
}

/** A dropped `DeckCreated` still folds its `created_at` (the earliest of every create wins). */
function foldDeletedDeckCreatedAt(
  state: CollectionState,
  p: { deck_id: string; created_at?: number },
  collector?: ApplyMutationCollector,
): void {
  const at = p.created_at ?? 0;
  if (at <= 0) return;
  const deck = state.decks.get(p.deck_id);
  if (deck) {
    if (deck.created_at > 0 && deck.created_at <= at) return;
    deck.created_at = at;
    collector?.deckIds.add(p.deck_id);
    return;
  }
  const pending = getOrCreatePendingDeckPatch(state, p.deck_id);
  if (pending.created_at === undefined || at < pending.created_at) pending.created_at = at;
  collector?.pendingDeckPatchKeys.add(p.deck_id);
}

/** Raises the deck's tombstone to `hlc`; the purge runs once the batch is in. */
export function applyDeckDeleted(
  state: CollectionState,
  deckId: string,
  hlc: string,
  work: DeckPurgeWork,
  collector?: ApplyMutationCollector,
): void {
  const key = deckTombstoneKey(deckId);
  const old = state.fieldHlcs.get(key);
  if (old !== undefined && compareHlc(hlc, old) <= 0) return;
  state.fieldHlcs.set(key, hlc);
  collector?.fieldHlcKeys.add(key);
  if (!work.decks.has(deckId)) work.decks.set(deckId, old);
}

/** The tombstone of the deck `noteId` is in, if that deck was ever deleted. */
function noteTombstone(state: CollectionState, noteId: string): string | undefined {
  const note = state.notes.get(noteId);
  return note && state.fieldHlcs.get(deckTombstoneKey(note.deck_id));
}

/** True when `noteId` is in a deleted deck and its floor is below that deck's tombstone. */
function noteNeedsFloor(state: CollectionState, noteId: string): boolean {
  const tombstone = noteTombstone(state, noteId);
  if (tombstone === undefined) return false;
  const floor = state.fieldHlcs.get(`note:${noteId}:floor`);
  return floor === undefined || compareHlc(floor, tombstone) < 0;
}

function raise(map: Map<string, string>, id: string, hlc: string): void {
  const prev = map.get(id);
  if (prev === undefined || compareHlc(hlc, prev) > 0) map.set(id, hlc);
}

/** Every card id `note` can derive (its deck's layouts, or every layout when the deck is gone). */
function noteCardIds(state: CollectionState, noteId: string): Set<string> {
  const ids = new Set(state.cardIdsByNote.get(noteId));
  const note = state.notes.get(noteId);
  if (!note) return ids;
  const typeId = state.decks.get(note.deck_id)?.note_type_id;
  for (const layout of state.layouts.values()) {
    if (typeId !== undefined && layout.note_type_id !== typeId) continue;
    for (const v of getVariantsForNoteLayout(note, layout))
      ids.add(deriveCardId(noteId, layout.id, v));
  }
  return ids;
}

interface Floors {
  decks: Map<string, string>;
  notes: Map<string, string>;
  cards: Map<string, string>;
}

function collectFloors(state: CollectionState, work: DeckPurgeWork): Floors {
  const floors: Floors = { decks: new Map(), notes: new Map(), cards: new Map() };
  const raised = new Map<string, string>();
  for (const [deckId, old] of work.decks) {
    const tombstone = state.fieldHlcs.get(deckTombstoneKey(deckId)) as string;
    floors.decks.set(deckId, tombstone);
    if (old !== undefined) raised.set(old, tombstone);
    for (const noteId of state.noteIdsByDeck.get(deckId) ?? []) work.notes.add(noteId);
  }
  for (const noteId of work.notes) {
    const tombstone = noteTombstone(state, noteId);
    if (tombstone !== undefined) raise(floors.notes, noteId, tombstone);
  }
  if (raised.size > 0) raiseOldFloors(state, raised, floors);
  for (const [noteId, floor] of floors.notes) {
    for (const cardId of noteCardIds(state, noteId)) raise(floors.cards, cardId, floor);
  }
  return floors;
}

/** Floors the previous tombstone set (notes and cards already gone) rise with it. */
function raiseOldFloors(state: CollectionState, raised: Map<string, string>, floors: Floors): void {
  for (const [key, hlc] of state.fieldHlcs) {
    const tombstone = raised.get(hlc);
    if (tombstone === undefined || !key.endsWith(':floor')) continue;
    const id = key.slice(5, -':floor'.length);
    raise(key.startsWith('note:') ? floors.notes : floors.cards, id, tombstone);
  }
}

/** The floor that applies to register `key`, or undefined when none does (or it is a floor). */
function registerFloor(
  floors: Floors,
  key: string,
): { floor: string; kind: string; id: string; rest: string } | undefined {
  const kindEnd = key.indexOf(':');
  const idEnd = key.indexOf(':', kindEnd + 1);
  if (idEnd < 0) return undefined;
  const kind = key.slice(0, kindEnd);
  const id = key.slice(kindEnd + 1, idEnd);
  const rest = key.slice(idEnd + 1);
  let map: Map<string, string> | undefined;
  if (kind === 'deck') map = rest === 'deleted' ? undefined : floors.decks;
  else if (kind === 'note' || kind === 'card')
    map = rest === 'floor' ? undefined : floors[`${kind}s`];
  const floor = map?.get(id);
  return floor === undefined ? undefined : { floor, kind, id, rest };
}

function writeFloors(
  state: CollectionState,
  kind: 'note' | 'card',
  floors: Map<string, string>,
  collector?: ApplyMutationCollector,
): void {
  for (const [id, floor] of floors) {
    const key = `${kind}:${id}:floor`;
    if (!isBelow(state, key, floor) && state.fieldHlcs.get(key) !== floor) {
      state.fieldHlcs.set(key, floor);
      collector?.fieldHlcKeys.add(key);
    }
  }
}

/**
 * Removes every register older than its deck's tombstone or its note's or card's floor. Returns
 * the floored notes that keep a field, header or seed register (they survive the purge).
 */
function pruneRegisters(
  state: CollectionState,
  floors: Floors,
  collector?: ApplyMutationCollector,
): Set<string> {
  const alive = new Set<string>();
  for (const [key, hlc] of state.fieldHlcs) {
    const reg = registerFloor(floors, key);
    if (!reg) continue;
    if (compareHlc(hlc, reg.floor) < 0) {
      state.fieldHlcs.delete(key);
      collector?.fieldHlcKeys.add(key);
    } else if (reg.kind === 'note' && reg.rest !== 'archived' && !reg.rest.startsWith('tagadd:')) {
      alive.add(reg.id);
    }
  }
  return alive;
}

function pruneReviews(
  state: CollectionState,
  cards: Map<string, string>,
  dirtyNotes: Set<string>,
  collector?: ApplyMutationCollector,
): void {
  for (const [cardId, floor] of cards) {
    const list = state.reviewsByCard.get(cardId);
    if (!list) continue;
    const keep = list.filter((r) => compareHlc(r.hlc, floor) >= 0);
    if (keep.length === list.length) continue;
    for (const r of list) {
      if (compareHlc(r.hlc, floor) < 0) state.reviewIdToCardId.delete(r.review_id);
    }
    if (keep.length > 0) state.reviewsByCard.set(cardId, keep);
    else state.reviewsByCard.delete(cardId);
    collector?.reviewCardIds.add(cardId);
    const noteId = state.cards.get(cardId)?.note_id;
    if (noteId !== undefined) dirtyNotes.add(noteId);
  }
}

/** Keeps only the note values whose register survived the purge (the rest go back to defaults). */
function trimNote(state: CollectionState, note: Note): void {
  const has = (rest: string): boolean => state.fieldHlcs.has(`note:${note.id}:${rest}`);
  note.fields = Object.fromEntries(
    Object.entries(note.fields).filter(([f]) => has(`field:${f}`) || has(`seedfield:${f}`)),
  );
  if (!has('tags') && !has('seedtags')) note.tags = [];
  if (!has('provenance')) note.provenance = { source: 'user', reviewed: true };
  if (!has('created_order')) note.created_order = 0;
  note.archived = state.noteArchivedState.get(note.id) ?? false;
  canonicalizeNoteTags(state, note);
  applyStarterNoteUpgrades(state, note);
}

function purgeNotes(
  state: CollectionState,
  notes: Map<string, string>,
  alive: Set<string>,
  dirtyNotes: Set<string>,
  collector?: ApplyMutationCollector,
): void {
  for (const noteId of notes.keys()) {
    if (!state.fieldHlcs.has(`note:${noteId}:archived`) && state.noteArchivedState.delete(noteId)) {
      collector?.noteArchivedKeys.add(noteId);
    }
    const note = state.notes.get(noteId);
    if (!note) continue;
    dirtyNotes.add(noteId);
    collector?.noteIds.add(noteId);
    if (alive.has(noteId)) {
      trimNote(state, note);
    } else {
      state.notes.delete(noteId);
      removeFromMapSet(state.noteIdsByDeck, note.deck_id, noteId);
    }
  }
}

/** The settings whose register survived, over the defaults. */
function survivingSettings(
  settings: Partial<DeckSettings>,
  has: (rest: string) => boolean,
  base: Partial<DeckSettings>,
): Partial<DeckSettings> {
  const next: Partial<DeckSettings> = { ...base };
  for (const key of DECK_SETTING_KEYS) {
    if (settings[key] !== undefined && (has(`settings:${key}`) || has(`created:${key}`))) {
      copyDeckSetting(next, settings, key);
    }
  }
  return next;
}

/** A deck with no create left: its surviving changes wait in its pending patch, as before a create. */
function pendingFromSurvivors(
  source: Deck | PendingDeckPatch | undefined,
  createdAt: number | undefined,
  has: (rest: string) => boolean,
): PendingDeckPatch | undefined {
  const next: PendingDeckPatch = { settings: {} };
  if (source?.name !== undefined && has('name')) next.name = source.name;
  if (source?.language !== undefined && has('language')) next.language = source.language;
  if (source?.archived !== undefined && has('archived')) next.archived = source.archived;
  if (source?.source !== undefined && has('source')) next.source = { ...source.source };
  if (source) next.settings = survivingSettings(source.settings, has, {});
  if (createdAt !== undefined && createdAt > 0) next.created_at = createdAt;
  const empty = Object.keys(next).length === 1 && Object.keys(next.settings).length === 0;
  return empty ? undefined : next;
}

function purgeDeck(
  state: CollectionState,
  deckId: string,
  collector?: ApplyMutationCollector,
): void {
  const has = (rest: string): boolean => state.fieldHlcs.has(`deck:${deckId}:${rest}`);
  const versions = state.deckFsrsParams.get(deckId);
  if (versions) {
    const keep = versions.filter((v) => has(`fsrs:${v.params_version}`));
    if (keep.length > 0) state.deckFsrsParams.set(deckId, keep);
    else state.deckFsrsParams.delete(deckId);
    collector?.fsrsDeckIds.add(deckId);
  }
  collector?.deckIds.add(deckId);
  const deck = state.decks.get(deckId);
  if (deck && has('note_type_id')) {
    // A create newer than the tombstone: a fresh deck keeps only what came after it.
    if (!has('archived')) deck.archived = false;
    if (!has('source')) delete deck.source;
    deck.settings = survivingSettings(deck.settings, has, DEFAULT_DECK_SETTINGS) as DeckSettings;
    return;
  }
  const pending = state.pendingDeckPatches.get(deckId);
  const next = pendingFromSurvivors(deck ?? pending, deck?.created_at ?? pending?.created_at, has);
  state.decks.delete(deckId);
  if (next) state.pendingDeckPatches.set(deckId, next);
  else state.pendingDeckPatches.delete(deckId);
  collector?.pendingDeckPatchKeys.add(deckId);
}

/**
 * Purges what this batch's deletes and late notes left below a tombstone (see the module doc).
 * Marks the decks and notes it touched dirty, so replay re-derives or removes their cards.
 */
export function purgeDeletedDecks(
  state: CollectionState,
  work: DeckPurgeWork,
  dirtyDecks: Set<string>,
  dirtyNotes: Set<string>,
  collector?: ApplyMutationCollector,
): void {
  if (work.decks.size === 0 && work.notes.size === 0) return;
  const floors = collectFloors(state, work);
  writeFloors(state, 'note', floors.notes, collector);
  writeFloors(state, 'card', floors.cards, collector);
  // Before the notes are trimmed: a starter upgrade older than the floor must not show again.
  pruneRetained(state);
  const alive = pruneRegisters(state, floors, collector);
  pruneReviews(state, floors.cards, dirtyNotes, collector);
  purgeNotes(state, floors.notes, alive, dirtyNotes, collector);
  for (const deckId of floors.decks.keys()) {
    purgeDeck(state, deckId, collector);
    dirtyDecks.add(deckId);
  }
}
