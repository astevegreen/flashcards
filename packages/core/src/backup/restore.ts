import type { CollectionState, EventFactory } from '../events/replay.ts';
import { isCardSuspended, isReviewActive } from '../events/replay.ts';
import { activeReviewTest, reviewDeckOf } from './active-reviews.ts';
import type { EventPayloadMap, KnownEvent, KnownEventType } from '../events/types.ts';
import type {
  Course,
  Deck,
  DeckFSRSParamsVersion,
  Note,
  Page,
  ReviewRecord,
} from '../model/types.ts';
import { compareCodeUnits } from '../compare.ts';
import { getDeckDescription } from '../decks/description.ts';
import {
  getDeckOrganization,
  getDeckOrganizationHistory,
  PRESET_SETTING_KEYS,
  type DeckPreset,
} from '../decks/fold.ts';
import { FLASH_NAMESPACE_UUID, uuidv5 } from '../ids.ts';
import { ownField } from '../model/note-fields.ts';

/**
 * Restoring a backup appends NEW events (authored by this device, at the current time) that move
 * the collection from what it is now to what the backup holds. Nothing in the log is rewritten,
 * so the restore syncs to every device like any other edit, can itself be undone by restoring
 * the `pre-restore` snapshot taken just before, and converges under the usual LWW rules:
 *
 * - decks, notes, layouts, note types, pages, courses and preferences get the backup's values;
 * - deck descriptions come back as the user's own text (so a package description never beats
 *   them); presets and folders get the backup's names and values, and every backup deck goes back
 *   to its preset and folder. A preset or folder deleted since the backup can't come back under
 *   its id (a delete is final), and a preset's weights can't be cleared, so those come back as a
 *   new preset or folder (with an id derived from the old one). Presets and folders
 *   made since the backup stay: decks the backup has leave them, and nothing is deleted;
 * - decks and notes the backup does not have are archived (nothing is ever deleted);
 * - reviews the backup has and the collection lost are recorded again with their original
 *   `review_id` (replay dedupes by id, so devices that still have them are unaffected);
 * - reviews made after the backup are kept (undoing them could not be reverted, so a restore
 *   never does it).
 *
 * Not restorable this way: a review that was undone after the backup (an undo is final), a review
 * older than a delete of its deck since (the restored deck gets new cards; the tombstone keeps hiding
 * it, and the summary counts it under `reviewsNotRestorable`), pages
 * the backup lacks (pages have no archive), presets and folders the backup lacks (they stay),
 * Study Sets and practice sessions (log-retained events), and deck fields added after this module
 * that no step here covers (they are carried by their own events).
 */

export type RestoreStep = {
  [K in KnownEventType]: { type: K; payload: EventPayloadMap[K] };
}[KnownEventType];

export interface RestoreSummary {
  decksAdded: number;
  decksChanged: number;
  decksArchived: number;
  notesAdded: number;
  notesChanged: number;
  notesArchived: number;
  notesRestored: number;
  reviewsAdded: number;
  reviewsUndone: number;
  /** Reviews made after the backup that the collection shows, which stay. */
  reviewsKept: number;
  /** Backup reviews undone since, or hidden by a delete of their deck since; neither can be reverted. */
  reviewsNotRestorable: number;
  noteTypesChanged: number;
  layoutsChanged: number;
  fsrsParamsChanged: number;
  suspensionsChanged: number;
  pagesChanged: number;
  coursesChanged: number;
  mediaAdded: number;
  preferencesChanged: boolean;
  descriptionsChanged: number;
  presetsChanged: number;
  foldersChanged: number;
  /** Decks moved back to the preset or folder they had. */
  groupingsChanged: number;
}

export interface RestorePlan {
  steps: RestoreStep[];
  summary: RestoreSummary;
}

export interface RestorePlanOptions {
  /** Clock for new FSRS parameter versions (default `Date.now()`). */
  nowMs?: number;
}

function stableJson(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort(compareCodeUnits);
  return `{${keys.map((k) => stableJsonEntry(k, obj[k])).join(',')}}`;
}

function stableJsonEntry(key: string, value: unknown): string {
  return `${JSON.stringify(key)}:${stableJson(value)}`;
}

function same(a: unknown, b: unknown): boolean {
  return stableJson(a) === stableJson(b);
}

function emptySummary(): RestoreSummary {
  return {
    decksAdded: 0,
    decksChanged: 0,
    decksArchived: 0,
    notesAdded: 0,
    notesChanged: 0,
    notesArchived: 0,
    notesRestored: 0,
    reviewsAdded: 0,
    reviewsUndone: 0,
    reviewsKept: 0,
    reviewsNotRestorable: 0,
    noteTypesChanged: 0,
    layoutsChanged: 0,
    fsrsParamsChanged: 0,
    suspensionsChanged: 0,
    pagesChanged: 0,
    coursesChanged: 0,
    mediaAdded: 0,
    preferencesChanged: false,
    descriptionsChanged: 0,
    presetsChanged: 0,
    foldersChanged: 0,
    groupingsChanged: 0,
  };
}

interface PlanContext {
  current: CollectionState;
  backup: CollectionState;
  steps: RestoreStep[];
  summary: RestoreSummary;
  nowMs: number;
}

function planModel(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  for (const nt of backup.noteTypes.values()) {
    if (!same(nt, current.noteTypes.get(nt.id))) {
      steps.push({ type: 'NoteTypeChanged', payload: { note_type: nt } });
      summary.noteTypesChanged += 1;
    }
  }
  for (const layout of backup.layouts.values()) {
    if (!same(layout, current.layouts.get(layout.id))) {
      steps.push({ type: 'LayoutChanged', payload: { layout } });
      summary.layoutsChanged += 1;
    }
  }
}

function planNewDeck(ctx: PlanContext, deck: Deck): void {
  ctx.steps.push({
    type: 'DeckCreated',
    payload: {
      deck_id: deck.id,
      name: deck.name,
      note_type_id: deck.note_type_id,
      language: deck.language,
      settings: deck.settings,
      ...(deck.source !== undefined ? { source: deck.source } : {}),
      created_at: deck.created_at,
    },
  });
  if (deck.archived) {
    ctx.steps.push({ type: 'DeckSettingsChanged', payload: { deck_id: deck.id, archived: true } });
  }
  ctx.summary.decksAdded += 1;
}

function planDeckSettings(ctx: PlanContext, deck: Deck, now: Deck): void {
  const patch: EventPayloadMap['DeckSettingsChanged'] = { deck_id: deck.id };
  if (now.name !== deck.name) patch.name = deck.name;
  if (now.language !== deck.language) patch.language = deck.language;
  if (now.archived !== deck.archived) patch.archived = deck.archived;
  if (!same(now.settings, deck.settings)) patch.settings = deck.settings;
  if (Object.keys(patch).length > 1) {
    ctx.steps.push({ type: 'DeckSettingsChanged', payload: patch });
    ctx.summary.decksChanged += 1;
  }
}

function planDeckSource(ctx: PlanContext, deck: Deck, now: Deck): void {
  if (deck.source !== undefined && !same(deck.source, now.source)) {
    ctx.steps.push({
      type: 'SourceLinked',
      payload: { target_kind: 'deck', target_id: deck.id, source: deck.source },
    });
  } else if (deck.source === undefined && now.source !== undefined) {
    ctx.steps.push({
      type: 'SourceUnlinked',
      payload: { target_kind: 'deck', target_id: deck.id },
    });
  }
}

function planDecks(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  for (const deck of backup.decks.values()) {
    const now = current.decks.get(deck.id);
    if (now) {
      planDeckSettings(ctx, deck, now);
      planDeckSource(ctx, deck, now);
    } else {
      planNewDeck(ctx, deck);
    }
  }
  for (const deck of current.decks.values()) {
    if (!backup.decks.has(deck.id) && !deck.archived) {
      steps.push({ type: 'DeckSettingsChanged', payload: { deck_id: deck.id, archived: true } });
      summary.decksArchived += 1;
    }
  }
}

function versionPayload(
  deckId: string,
  v: DeckFSRSParamsVersion,
): EventPayloadMap['DeckFSRSParamsChanged'] {
  return {
    deck_id: deckId,
    params_version: v.params_version,
    effective_from: v.effective_from,
    params: v.params,
    ...(v.reschedule_existing !== undefined ? { reschedule_existing: v.reschedule_existing } : {}),
  };
}

function planFsrsParams(ctx: PlanContext): void {
  const { current, backup, steps, summary, nowMs } = ctx;
  for (const [deckId, versions] of backup.deckFsrsParams) {
    const now = current.deckFsrsParams.get(deckId) ?? [];
    let changed = false;
    for (const v of versions) {
      if (
        !same(
          v,
          now.find((n) => n.params_version === v.params_version),
        )
      ) {
        steps.push({ type: 'DeckFSRSParamsChanged', payload: versionPayload(deckId, v) });
        changed = true;
      }
    }
    const backupActive = versions.at(-1);
    const currentMax = now.reduce((m, v) => Math.max(m, v.params_version), 0);
    const currentActive = now.find((v) => v.params_version === currentMax);
    if (
      backupActive &&
      currentActive &&
      currentMax > backupActive.params_version &&
      !same(currentActive.params, backupActive.params)
    ) {
      // A newer version on this side would win; a new one brings the backup's parameters back.
      steps.push({
        type: 'DeckFSRSParamsChanged',
        payload: {
          deck_id: deckId,
          params_version: currentMax + 1,
          effective_from: nowMs,
          params: backupActive.params,
          reschedule_existing: false,
        },
      });
      changed = true;
    }
    if (changed) summary.fsrsParamsChanged += 1;
  }
}

/** Field registers can't be removed, only emptied: a missing field and `''` are the same. */
function sameFields(a: Record<string, string>, b: Record<string, string>): boolean {
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if ((ownField(a, key) ?? '') !== (ownField(b, key) ?? '')) return false;
  }
  return true;
}

function noteContentDiffers(now: Note, note: Note): boolean {
  return (
    now.deck_id !== note.deck_id ||
    now.source_key !== note.source_key ||
    now.created_order !== note.created_order ||
    !sameFields(now.fields, note.fields) ||
    !same(now.tags, note.tags) ||
    !same(now.provenance, note.provenance)
  );
}

function noteUpsertPayload(note: Note, now: Note | undefined): EventPayloadMap['NoteUpserted'] {
  const fields: Record<string, string> = { ...note.fields };
  // Fields are per-field registers: a field the backup lacks is cleared, not left behind.
  for (const key of Object.keys(now?.fields ?? {})) {
    if (!Object.hasOwn(fields, key)) fields[key] = '';
  }
  return {
    note_id: note.id,
    deck_id: note.deck_id,
    source_key: note.source_key,
    fields,
    tags: [...note.tags],
    provenance: note.provenance,
    created_order: note.created_order,
  };
}

function planNoteArchive(ctx: PlanContext, note: Note, now: Note | undefined): void {
  const archivedNow = now?.archived ?? ctx.current.noteArchivedState.get(note.id) ?? false;
  if (note.archived === archivedNow) return;
  if (note.archived) {
    ctx.steps.push({ type: 'NoteArchived', payload: { note_id: note.id } });
    if (now) ctx.summary.notesArchived += 1;
  } else {
    ctx.steps.push({ type: 'NoteRestored', payload: { note_id: note.id } });
    if (now) ctx.summary.notesRestored += 1;
  }
}

function planNotes(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  for (const note of backup.notes.values()) {
    const now = current.notes.get(note.id);
    if (!now) {
      steps.push({ type: 'NoteUpserted', payload: noteUpsertPayload(note, now) });
      summary.notesAdded += 1;
    } else if (noteContentDiffers(now, note)) {
      steps.push({ type: 'NoteUpserted', payload: noteUpsertPayload(note, now) });
      summary.notesChanged += 1;
    }
    planNoteArchive(ctx, note, now);
  }
  for (const note of current.notes.values()) {
    if (!backup.notes.has(note.id) && !note.archived) {
      steps.push({ type: 'NoteArchived', payload: { note_id: note.id } });
      summary.notesArchived += 1;
    }
  }
}

/** A leech's suspension comes back as a leech one (its note carries the `leech` tag). */
function suspendReason(backup: CollectionState, cardId: string): 'manual' | 'leech' {
  const noteId = backup.cards.get(cardId)?.note_id;
  const tags = noteId ? backup.notes.get(noteId)?.tags : undefined;
  return tags?.includes('leech') ? 'leech' : 'manual';
}

function planSuspensions(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  for (const cardId of backup.cards.keys()) {
    const wanted = isCardSuspended(backup, cardId);
    if (wanted === isCardSuspended(current, cardId)) continue;
    steps.push(
      wanted
        ? {
            type: 'CardSuspended',
            payload: { card_id: cardId, reason: suspendReason(backup, cardId) },
          }
        : { type: 'CardUnsuspended', payload: { card_id: cardId } },
    );
    summary.suspensionsChanged += 1;
  }
}

function reviewPayload(r: ReviewRecord): EventPayloadMap['ReviewRecorded'] {
  return {
    review_id: r.review_id,
    card_id: r.card_id,
    rating: r.rating,
    reviewed_at: r.reviewed_at,
    tz_offset: r.tz_offset,
    duration_ms: r.duration_ms,
    answer_mode: r.answer_mode,
    ...(r.typed_answer !== undefined ? { typed_answer: r.typed_answer } : {}),
    fsrs_params_version: r.fsrs_params_version,
    resulting_due_at: r.resulting_due_at,
  };
}

function allReviews(state: CollectionState): ReviewRecord[] {
  const out: ReviewRecord[] = [];
  for (const list of state.reviewsByCard.values()) out.push(...list);
  out.sort((a, b) => a.reviewed_at - b.reviewed_at || compareCodeUnits(a.review_id, b.review_id));
  return out;
}

interface ReviewLookups {
  currentIds: Set<string>;
  /**
   * The deck a backup card's reviews count under (its note's deck, which the restore brings back),
   * a removed variant's too when either the backup or this device has a tombstone for that deck.
   */
  backupDeckOf: (cardId: string) => string;
}

/**
 * One review the backup holds: record it again, undo it, or note that it can't come back (undone
 * since, or older than a delete of its deck this device has: the restored deck gets new cards).
 */
function planBackupReview(ctx: PlanContext, r: ReviewRecord, lookups: ReviewLookups): void {
  const { backup, current, steps, summary } = ctx;
  const undoneNow = current.undoneReviewIds.has(r.review_id);
  const known = lookups.currentIds.has(r.review_id);
  if (backup.undoneReviewIds.has(r.review_id)) {
    if (known && !undoneNow) {
      steps.push({ type: 'ReviewUndone', payload: { review_id: r.review_id } });
      summary.reviewsUndone += 1;
    }
    return;
  }
  const deckId = lookups.backupDeckOf(r.card_id);
  // A review the backup hides too (taken after a delete of its deck) stays hidden.
  if (!isReviewActive(backup, r, deckId)) return;
  // Older than a tombstone this device has: hidden here whether or not this device has it. One it
  // lacks is not recorded again either, since a new event's HLC would pass the tombstone here while
  // a device holding the original (same `review_id`, old HLC) keeps it hidden.
  if (undoneNow || !isReviewActive(current, r, deckId)) {
    summary.reviewsNotRestorable += 1;
  } else if (!known) {
    steps.push({ type: 'ReviewRecorded', payload: reviewPayload(r) });
    summary.reviewsAdded += 1;
  }
}

function planReviews(ctx: PlanContext): void {
  const { current, backup, summary } = ctx;
  const currentReviews = allReviews(current);
  const currentIds = new Set(current.reviewIdToCardId.keys());
  for (const r of currentReviews) currentIds.add(r.review_id);
  const backupReviews = allReviews(backup);
  const backupIds = new Set(backupReviews.map((r) => r.review_id));
  const lookups = { currentIds, backupDeckOf: reviewDeckOf(backup, current) };
  for (const r of backupReviews) planBackupReview(ctx, r, lookups);
  const shownNow = activeReviewTest(current);
  for (const r of currentReviews) {
    if (backupIds.has(r.review_id) || !shownNow(r)) continue;
    summary.reviewsKept += 1;
  }
}

function pageContent(page: Page | undefined): Omit<Page, 'read_at'> | undefined {
  if (!page) return undefined;
  const { read_at: _readAt, ...content } = page;
  return content;
}

function planPages(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  for (const page of backup.pages.values()) {
    const now = current.pages.get(page.id);
    if (!same(pageContent(page), pageContent(now))) {
      steps.push({
        type: 'PageUpserted',
        payload: {
          page_id: page.id,
          slug: page.slug,
          title: page.title,
          markdown: page.markdown,
          ...(page.lang !== undefined ? { lang: page.lang } : {}),
          tags: [...page.tags],
          ...(page.source !== undefined ? { source: page.source } : {}),
        },
      });
      summary.pagesChanged += 1;
    }
    if (page.read_at !== undefined && now?.read_at === undefined) {
      steps.push({ type: 'PageRead', payload: { page_id: page.id, read_at: page.read_at } });
    }
  }
}

function planCourses(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  const change = (course: Course): void => {
    steps.push({ type: 'CourseChanged', payload: { course } });
    summary.coursesChanged += 1;
  };
  for (const course of backup.courses.values()) {
    if (!same(course, current.courses.get(course.id))) change(course);
  }
  for (const course of current.courses.values()) {
    if (!backup.courses.has(course.id) && !course.archived) change({ ...course, archived: true });
  }
}

function planMediaAndPreferences(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  for (const [hash, entry] of backup.media) {
    if (!current.media.has(hash)) {
      steps.push({ type: 'MediaAdded', payload: { media: entry } });
      summary.mediaAdded += 1;
    }
  }
  if (!same(backup.preferences, current.preferences)) {
    steps.push({ type: 'PreferencesChanged', payload: { preferences: backup.preferences } });
    summary.preferencesChanged = true;
  }
}

function planDescriptions(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  for (const deck of backup.decks.values()) {
    const wanted = getDeckDescription(backup, deck.id);
    if (wanted === getDeckDescription(current, deck.id)) continue;
    // Written as the user's own text: a package description never wins over it.
    steps.push({
      type: 'DeckDescriptionChanged',
      payload: { deck_id: deck.id, description: wanted },
    });
    summary.descriptionsChanged += 1;
  }
}

/**
 * The id a backup preset or folder comes back under: its own, unless that id was deleted since
 * (a delete is final) or `usable` rejects the live one; then the first of a fixed chain of ids
 * derived from it that is free or usable. Deterministic, so planning again is a fixed point.
 */
function restoredGroupId<T>(
  kind: 'preset' | 'folder',
  id: string,
  live: ReadonlyMap<string, T>,
  deleted: ReadonlySet<string>,
  usable: (now: T) => boolean,
): string {
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? id : uuidv5(FLASH_NAMESPACE_UUID, `restore:${kind}:${id}:${n}`);
    const now = live.get(candidate);
    if (now !== undefined ? usable(now) : !deleted.has(candidate)) return candidate;
  }
}

/** One backup preset: its id in the restored collection (see the module comment). */
function planPreset(ctx: PlanContext, preset: DeckPreset, deleted: ReadonlySet<string>): string {
  const live = getDeckOrganization(ctx.current).presets;
  // A preset's weights can't be cleared: one with weights can't hold a backup preset without.
  const id = restoredGroupId('preset', preset.id, live, deleted, (now) => {
    return now.w === undefined || preset.w !== undefined;
  });
  const base = live.get(id);
  const payload: EventPayloadMap['DeckPresetSaved'] = { preset_id: id };
  if (base?.name !== preset.name) payload.name = preset.name;
  const settings: Partial<DeckPreset['settings']> = {};
  for (const key of PRESET_SETTING_KEYS) {
    if (base?.settings[key] !== preset.settings[key]) settings[key] = preset.settings[key];
  }
  if (Object.keys(settings).length > 0) payload.settings = settings;
  if (preset.w && !same(base?.w, preset.w)) payload.w = [...preset.w];
  if (Object.keys(payload).length > 1) {
    ctx.steps.push({ type: 'DeckPresetSaved', payload });
    ctx.summary.presetsChanged += 1;
  }
  return id;
}

function planFolders(ctx: PlanContext, deleted: ReadonlySet<string>): Map<string, string> {
  const { current, backup, steps, summary } = ctx;
  const ids = new Map<string, string>();
  const live = getDeckOrganization(current).folders;
  for (const folder of getDeckOrganization(backup).folders.values()) {
    const id = restoredGroupId('folder', folder.id, live, deleted, () => true);
    ids.set(folder.id, id);
    if (live.get(id)?.name !== folder.name) {
      steps.push({ type: 'DeckFolderSaved', payload: { folder_id: id, name: folder.name } });
      summary.foldersChanged += 1;
    }
  }
  return ids;
}

function planOrganization(ctx: PlanContext): void {
  const { current, backup, steps, summary } = ctx;
  const history = getDeckOrganizationHistory(current);
  const backupOrg = getDeckOrganization(backup);
  const currentOrg = getDeckOrganization(current);
  const presetIds = new Map<string, string>();
  for (const preset of backupOrg.presets.values()) {
    presetIds.set(preset.id, planPreset(ctx, preset, history.deletedPresetIds));
  }
  const folderIds = planFolders(ctx, history.deletedFolderIds);
  for (const deck of backup.decks.values()) {
    const backupPreset = backupOrg.presetByDeck.get(deck.id);
    const backupFolder = backupOrg.folderByDeck.get(deck.id);
    const wantPreset = backupPreset === undefined ? null : (presetIds.get(backupPreset) ?? null);
    const wantFolder = backupFolder === undefined ? null : (folderIds.get(backupFolder) ?? null);
    const payload: EventPayloadMap['DeckGroupingChanged'] = { deck_id: deck.id };
    if ((currentOrg.presetByDeck.get(deck.id) ?? null) !== wantPreset)
      payload.preset_id = wantPreset;
    if ((currentOrg.folderByDeck.get(deck.id) ?? null) !== wantFolder)
      payload.folder_id = wantFolder;
    if (Object.keys(payload).length > 1) {
      steps.push({ type: 'DeckGroupingChanged', payload });
      summary.groupingsChanged += 1;
    }
  }
}

/** Plans the events that bring `current` to the content of `backup` (see the module comment). */
export function planBackupRestore(
  current: CollectionState,
  backup: CollectionState,
  options: RestorePlanOptions = {},
): RestorePlan {
  const ctx: PlanContext = {
    current,
    backup,
    steps: [],
    summary: emptySummary(),
    nowMs: options.nowMs ?? Date.now(),
  };
  // Order: model before decks, decks before notes, notes before cards and reviews.
  planModel(ctx);
  planDecks(ctx);
  planFsrsParams(ctx);
  planDescriptions(ctx);
  planOrganization(ctx);
  planPages(ctx);
  planCourses(ctx);
  planMediaAndPreferences(ctx);
  planNotes(ctx);
  planSuspensions(ctx);
  planReviews(ctx);
  return { steps: ctx.steps, summary: ctx.summary };
}

/** Turns planned steps into events from this device's factory. */
export function restoreStepsToEvents(
  steps: readonly RestoreStep[],
  factory: EventFactory,
  nowMs: number = Date.now(),
): KnownEvent[] {
  return steps.map((step) =>
    factory.create(step.type, step.payload as EventPayloadMap[typeof step.type], nowMs),
  );
}
