import { default_w } from 'ts-fsrs';
import {
  isCardSuspended,
  isReviewActive,
  resolveDeckFsrsConfig,
  type CollectionState,
} from '../events/replay.ts';
import { getNextStudyDayRolloverMs, getStudyDayIndex } from '../fsrs/scheduler.ts';
import { hasTagAddRegister } from '../events/tag-adds.ts';
import type { NoteTagsAddedPayload, NoteUpsertedPayload } from '../events/types.ts';
import type { Card, Note } from '../model/types.ts';
import { compareCodeUnits } from '../compare.ts';

/**
 * Phase 9 shared filter model (blueprint §15 Phase 9): one plain, JSON-safe description of a
 * card selection used by Browse, filtered Study sessions and (later) synced Study Sets.
 * Every criterion is optional; criteria combine with AND. Evaluation is deterministic for a
 * given `(state, filter, nowMs, tzOffsetMinutes)` and never forks FSRS state.
 */

/** Lapse count at which a card is treated as a leech (Anki / Flashcards Deluxe default). */
export const LEECH_LAPSE_THRESHOLD = 8;

/**
 * The `leech` category. Reaching {@link LEECH_LAPSE_THRESHOLD} lapses tags the note `leech` (a real
 * tag, see {@link planLeechTag}); the filter also keeps matching such cards virtually, so leeches
 * from before the tag existed (or imported histories) still match.
 */
export const LEECH_CATEGORY = 'leech';

/** `empty`: the layout's required field is empty; the card keeps its history but is not studied. */
export type CardStateKind = 'new' | 'learning' | 'review' | 'due' | 'suspended' | 'leech' | 'empty';

export const CARD_STATE_KINDS: readonly CardStateKind[] = [
  'new',
  'learning',
  'review',
  'due',
  'suspended',
  'leech',
  'empty',
];

export type CategoryMatchMode = 'any' | 'all' | 'none';

export interface CategoryCriterion {
  mode: CategoryMatchMode;
  /** Note tags. `a` also matches the hierarchical children `a::b`, `a::b::c` (case-insensitive). */
  tags: readonly string[];
}

export interface PerformanceCriterion {
  /** FSRS lapses (Review -> Again transitions) >= N. */
  minLapses?: number;
  /** Total active (not undone) Again ratings >= N, including misses while still learning. */
  minAgainCount?: number;
  /** At least one active Again rating within the last N study days (today counts as day 1). */
  failedWithinDays?: number;
  /** Current FSRS recall probability strictly below this value (0..1). Unreviewed cards never match. */
  maxRetrievability?: number;
  /**
   * Keep only the N hardest cards among those matching every other criterion, ranked like MCP
   * `get_weak_cards`: lapses desc, stability asc, difficulty desc, card id. Unreviewed cards are skipped.
   */
  hardest?: number;
}

export interface CardFilter {
  /** Any of these decks. Omitted or empty = every deck. */
  deckIds?: readonly string[];
  categories?: CategoryCriterion;
  /** Card matches when it has ANY of these states. Omitted or empty = any state. */
  states?: readonly CardStateKind[];
  performance?: PerformanceCriterion;
  /**
   * Any of these notes. Omitted or empty = every note. Only for a session that runs now (a section
   * of the deck map): `normalizeCardFilter` drops it, so it is never saved or synced, where an
   * older version would ignore it and study the whole deck.
   */
  noteIds?: readonly string[];
}

export interface CardFilterContext {
  nowMs: number;
  /** Minutes east of UTC (e.g. `-new Date().getTimezoneOffset()`, +540 for KST). */
  tzOffsetMinutes: number;
  /** Global study-day rollover hour override (defaults to `state.preferences.day_start_hour`). */
  dayStartHour?: number;
  /** Drop suspended cards before ranking (the study queue sets this). */
  excludeSuspended?: boolean;
  /** Leech lapse threshold override (defaults to {@link LEECH_LAPSE_THRESHOLD}). */
  leechThreshold?: number;
}

const MS_PER_DAY = 86_400_000;

function round4(value: number): number {
  return Number(value.toFixed(4));
}

function normalizeTag(tag: string): string {
  return tag.normalize('NFC').trim().toLowerCase();
}

function normalizeTagList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(
      raw
        .filter((v): v is string => typeof v === 'string')
        .map(normalizeTag)
        .filter((v) => v.length > 0),
    ),
  ].sort(compareCodeUnits);
}

function isCategoryMatchMode(value: unknown): value is CategoryMatchMode {
  return value === 'any' || value === 'all' || value === 'none';
}

/**
 * The canonical form of an untrusted category criterion: lowercased, deduped, sorted tags;
 * `undefined` when the mode is unknown or no tag is left. Whole filters: `filter-normalize.ts`.
 */
export function normalizeCategories(raw: unknown): CategoryCriterion | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const c = raw as Record<string, unknown>;
  const mode = c['mode'];
  const tags = normalizeTagList(c['tags']);
  return isCategoryMatchMode(mode) && tags.length > 0 ? { mode, tags } : undefined;
}

/** True when the filter selects everything (no criterion set). */
export function isCardFilterEmpty(filter: CardFilter | undefined): boolean {
  if (!filter) return true;
  return (
    (filter.deckIds?.length ?? 0) === 0 &&
    (filter.categories?.tags.length ?? 0) === 0 &&
    (filter.states?.length ?? 0) === 0 &&
    (filter.noteIds?.length ?? 0) === 0 &&
    (filter.performance === undefined || Object.keys(filter.performance).length === 0)
  );
}

export function isLeechCard(card: Card, threshold: number = LEECH_LAPSE_THRESHOLD): boolean {
  return card.schedule.lapses >= threshold;
}

/**
 * Optional leech auto-suspend (Phase 9, default off). Decided once, at review time, by the device
 * that records the review: true when the setting is on, the card is not already suspended, and
 * this review takes its lapses from below {@link LEECH_LAPSE_THRESHOLD} to the threshold or above.
 * The caller then appends one `CardSuspended { reason: 'leech' }` next to the `ReviewRecorded`, so
 * every device (older builds included) replays the same suspension from the log.
 */
export function shouldAutoSuspendLeech(
  state: CollectionState,
  cardId: string,
  lapsesBefore: number,
  lapsesAfter: number,
): boolean {
  return (
    state.preferences.leech_auto_suspend === true &&
    lapsesBefore < LEECH_LAPSE_THRESHOLD &&
    lapsesAfter >= LEECH_LAPSE_THRESHOLD &&
    !isCardSuspended(state, cardId)
  );
}

/** True when one of the note's stored tags is exactly the `leech` category (any spelling). */
function hasLeechTag(note: Note): boolean {
  return note.tags.some((t) => normalizeTag(t) === LEECH_CATEGORY);
}

/**
 * Leech tag (Phase 9): the review that takes a card's lapses from below
 * {@link LEECH_LAPSE_THRESHOLD} to the threshold or above also tags its note `leech`, as one
 * set-union `NoteTagsAdded` appended next to the `ReviewRecorded` by the reviewing device (so every
 * device replays the same tag, and a concurrent tag edit elsewhere is never overwritten).
 * `undefined` when the review doesn't cross the threshold or the note is already tagged.
 */
export function planLeechTag(
  state: CollectionState,
  card: Card,
  lapsesBefore: number,
  lapsesAfter: number,
): NoteTagsAddedPayload | undefined {
  if (lapsesBefore >= LEECH_LAPSE_THRESHOLD || lapsesAfter < LEECH_LAPSE_THRESHOLD)
    return undefined;
  const note = state.notes.get(card.note_id);
  if (!note || hasLeechTag(note)) return undefined;
  return { note_id: note.id, tags: [LEECH_CATEGORY], reason: 'leech' };
}

/**
 * Leech backfill: notes with a card that already has {@link LEECH_LAPSE_THRESHOLD}+ lapses (from
 * before leech tagging existed, an older build, or an imported review history) but no `leech`
 * tag. One set-union `NoteTagsAdded { reason: 'leech-backfill' }` per note, in note id order.
 *
 * Converges and is idempotent: replay merges adds as a set (`events/tag-adds.ts`), so two devices
 * backfilling the same note concurrently end with one `leech` tag, and once the tag (or any
 * earlier `leech` add, e.g. one the user has since removed by editing the tags) is in the log the
 * note is skipped, so a removed tag never comes back.
 */
export function planLeechBackfill(state: CollectionState): NoteTagsAddedPayload[] {
  const noteIds = new Set<string>();
  for (const card of state.cards.values()) {
    if (isLeechCard(card)) noteIds.add(card.note_id);
  }
  const out: NoteTagsAddedPayload[] = [];
  for (const noteId of [...noteIds].sort(compareCodeUnits)) {
    const note = state.notes.get(noteId);
    if (!note || hasLeechTag(note) || hasTagAddRegister(state, noteId, LEECH_CATEGORY)) continue;
    out.push({ note_id: noteId, tags: [LEECH_CATEGORY], reason: 'leech-backfill' });
  }
  return out;
}

/**
 * Undo of the review that tagged a note `leech` (see {@link planLeechTag}): removes the tag again
 * unless another card of the note is still a leech. `undefined` when nothing changes.
 */
export function planLeechTagUndo(
  state: CollectionState,
  card: Card,
): NoteUpsertedPayload | undefined {
  const note = state.notes.get(card.note_id);
  if (!note || !hasLeechTag(note)) return undefined;
  for (const siblingId of state.cardIdsByNote.get(note.id) ?? []) {
    const sibling = state.cards.get(siblingId);
    if (siblingId !== card.id && sibling && isLeechCard(sibling)) return undefined;
  }
  return {
    note_id: note.id,
    deck_id: note.deck_id,
    source_key: note.source_key,
    fields: {},
    tags: note.tags.filter((t) => normalizeTag(t) !== LEECH_CATEGORY),
  };
}

/** Calls `visit` with a tag and each of its `::` parents until one returns true. */
function someTagLevel(tag: string, visit: (level: string) => boolean): boolean {
  for (let end = tag.indexOf('::'); end !== -1; end = tag.indexOf('::', end + 1)) {
    if (visit(tag.slice(0, end))) return true;
  }
  return visit(tag);
}

/**
 * {@link matchesCategoryCriterion} for many cards: the wanted tags are normalized once, and each
 * tag of a card is looked up in them together with its parents.
 */
export function compileCategoryCriterion(
  criterion: CategoryCriterion | undefined,
): (tagsLower: readonly string[]) => boolean {
  if (!criterion || criterion.tags.length === 0) return () => true;
  const wanted = new Set(criterion.tags.map(normalizeTag));
  if (criterion.mode === 'all') {
    return (tagsLower) => {
      const found = new Set<string>();
      const collect = (level: string): boolean => {
        if (wanted.has(level)) found.add(level);
        return found.size === wanted.size;
      };
      return tagsLower.some((t) => someTagLevel(t, collect));
    };
  }
  const isWanted = (level: string): boolean => wanted.has(level);
  const any = criterion.mode === 'any';
  return (tagsLower) => tagsLower.some((t) => someTagLevel(t, isWanted)) === any;
}

/**
 * Category (tag) matching for a set of lowercased tags. `any`: at least one wanted tag,
 * `all`: every wanted tag, `none`: no wanted tag. Hierarchical `parent::child` aware.
 */
export function matchesCategoryCriterion(
  tagsLower: readonly string[],
  criterion: CategoryCriterion | undefined,
): boolean {
  return compileCategoryCriterion(criterion)(tagsLower);
}

function effectiveDayStart(state: CollectionState, deckId: string, ctx: CardFilterContext): number {
  const globalHour = ctx.dayStartHour ?? state.preferences.day_start_hour;
  const override = state.decks.get(deckId)?.settings.day_start_hour;
  return override !== undefined && override >= 0 && override <= 23 ? override : globalHour;
}

/** Every {@link CardStateKind} the card currently has. */
export function getCardStateKinds(
  state: CollectionState,
  card: Card,
  ctx: CardFilterContext,
): Set<CardStateKind> {
  const kinds = new Set<CardStateKind>();
  const s = card.schedule;
  // An empty card is never studied, so it has no study state of its own (only `empty`).
  if (card.empty === true) kinds.add('empty');
  else if (s.state === 0) kinds.add('new');
  else if (s.state === 1 || s.state === 3) kinds.add('learning');
  else kinds.add('review');
  if (card.empty !== true && s.state !== 0) {
    const dayStart = effectiveDayStart(state, card.deck_id, ctx);
    if (s.due < getNextStudyDayRolloverMs(ctx.nowMs, ctx.tzOffsetMinutes, dayStart)) {
      kinds.add('due');
    }
  }
  if (isCardSuspended(state, card.id)) kinds.add('suspended');
  if (isLeechCard(card, ctx.leechThreshold)) kinds.add('leech');
  return kinds;
}

/**
 * Current FSRS recall probability `R(t, S)` from the deck's active parameters (FSRS-6 power
 * forgetting curve; FSRS-5 decay 0.5 for 19-weight parameter sets). `undefined` for new cards.
 */
export function computeCardRetrievability(
  state: CollectionState,
  card: Card,
  nowMs: number,
): number | undefined {
  const s = card.schedule;
  const lastReview = s.last_review ?? card.last_reviewed_at;
  if (s.state === 0 || lastReview === undefined || !(s.stability > 0)) return undefined;
  const config = resolveDeckFsrsConfig(state, card.deck_id, nowMs);
  const w = config.w ?? default_w;
  const w20 = w.length > 20 ? w[20] : undefined;
  const decay = w20 !== undefined && w20 > 0 ? w20 : 0.5;
  const factor = Math.pow(0.9, -1 / decay) - 1;
  const elapsedDays = Math.max(0, nowMs - lastReview) / MS_PER_DAY;
  return Math.pow(1 + (factor * elapsedDays) / s.stability, -decay);
}

/** MCP `get_weak_cards` ordering: lapses desc, stability asc, difficulty desc, card id asc. */
export function compareHardestCards(a: Card, b: Card): number {
  return (
    b.schedule.lapses - a.schedule.lapses ||
    round4(a.schedule.stability) - round4(b.schedule.stability) ||
    round4(b.schedule.difficulty) - round4(a.schedule.difficulty) ||
    compareCodeUnits(a.id, b.id)
  );
}

/** The `n` hardest of `cards` ({@link compareHardestCards} order). */
export function rankHardestCards(cards: readonly Card[], n: number): Card[] {
  return [...cards].sort(compareHardestCards).slice(0, n);
}

/**
 * The "hardest N" cap of a due-only queue, bounded per study day. Each card of the selection
 * already reviewed today holds one of the N slots (and stays queued while it is due again, e.g.
 * in a learning step); the slots left go to the hardest due cards not reviewed yet today.
 * Answering a card therefore never frees a slot for the (N+1)th hardest one: the session stops
 * after N cards and the cap resets at the next study day. Deterministic from `ReviewRecorded`.
 *
 * `reviewedToday` holds the ids of the selection's cards (the filter without `hardest`) with an
 * active review today. Returns the ids of `due` to keep.
 */
export function keepHardestDueToday(
  due: readonly Card[],
  hardest: number,
  reviewedToday: ReadonlySet<string>,
): Set<string> {
  const keep = new Set<string>();
  const fresh: Card[] = [];
  for (const card of due) {
    if (reviewedToday.has(card.id)) keep.add(card.id);
    else fresh.push(card);
  }
  const slots = Math.max(0, hardest - reviewedToday.size);
  for (const card of rankHardestCards(fresh, slots)) keep.add(card.id);
  return keep;
}

/**
 * Splits a filter into its `performance.hardest` cap and everything else. Queues that only take
 * due cards (on-schedule Study Sets, review ahead) apply the other criteria, then the due check,
 * and rank the hardest N last, so "the 50 hardest" means the 50 hardest cards that are due rather
 * than whichever of the 50 hardest overall happen to be due.
 */
export function splitHardestCriterion(filter: CardFilter): {
  base: CardFilter;
  hardest: number | undefined;
} {
  const hardest = filter.performance?.hardest;
  if (hardest === undefined || !filter.performance) return { base: filter, hardest: undefined };
  const performance: PerformanceCriterion = { ...filter.performance };
  delete performance.hardest;
  const base: CardFilter = { ...filter };
  if (Object.keys(performance).length > 0) base.performance = performance;
  else delete base.performance;
  return { base, hardest };
}

export function countAgain(
  state: CollectionState,
  card: Card,
  ctx: CardFilterContext,
  withinDays: number | undefined,
): { total: number; recent: number } {
  const reviews = state.reviewsByCard.get(card.id);
  let total = 0;
  let recent = 0;
  if (!reviews) return { total, recent };
  let firstRecentDay = Number.NEGATIVE_INFINITY;
  let dayStart = 4;
  if (withinDays !== undefined) {
    dayStart = effectiveDayStart(state, card.deck_id, ctx);
    firstRecentDay = getStudyDayIndex(ctx.nowMs, ctx.tzOffsetMinutes, dayStart) - (withinDays - 1);
  }
  for (const r of reviews) {
    if (r.rating !== 1 || !isReviewActive(state, r, card.deck_id)) continue;
    total += 1;
    if (
      withinDays !== undefined &&
      r.reviewed_at <= ctx.nowMs &&
      getStudyDayIndex(r.reviewed_at, ctx.tzOffsetMinutes, dayStart) >= firstRecentDay
    ) {
      recent += 1;
    }
  }
  return { total, recent };
}

type CategoryTest = ReturnType<typeof compileCategoryCriterion>;

function matchesCategories(
  card: Card,
  note: Note,
  categories: CategoryTest | undefined,
  ctx: CardFilterContext,
): boolean {
  if (!categories) return true;
  const tags = note.tags.map(normalizeTag);
  if (isLeechCard(card, ctx.leechThreshold)) tags.push(LEECH_CATEGORY);
  return categories(tags);
}

function matchesStates(
  state: CollectionState,
  card: Card,
  filter: CardFilter,
  ctx: CardFilterContext,
): boolean {
  if (!filter.states || filter.states.length === 0) return true;
  const kinds = getCardStateKinds(state, card, ctx);
  return filter.states.some((k) => kinds.has(k));
}

function matchesAgainCriteria(
  state: CollectionState,
  card: Card,
  perf: PerformanceCriterion,
  ctx: CardFilterContext,
): boolean {
  if (perf.minAgainCount === undefined && perf.failedWithinDays === undefined) return true;
  const again = countAgain(state, card, ctx, perf.failedWithinDays);
  if (perf.minAgainCount !== undefined && again.total < perf.minAgainCount) return false;
  return perf.failedWithinDays === undefined || again.recent > 0;
}

function matchesRetrievability(
  state: CollectionState,
  card: Card,
  perf: PerformanceCriterion,
  nowMs: number,
): boolean {
  if (perf.maxRetrievability === undefined) return true;
  const r = computeCardRetrievability(state, card, nowMs);
  return r !== undefined && r < perf.maxRetrievability;
}

function matchesPerformance(
  state: CollectionState,
  card: Card,
  perf: PerformanceCriterion | undefined,
  ctx: CardFilterContext,
): boolean {
  if (!perf) return true;
  if (perf.minLapses !== undefined && card.schedule.lapses < perf.minLapses) return false;
  if (!matchesAgainCriteria(state, card, perf, ctx)) return false;
  if (!matchesRetrievability(state, card, perf, ctx.nowMs)) return false;
  // `hardest` ranks reviewed cards only.
  const unreviewed = card.schedule.reps === 0 && card.schedule.lapses === 0;
  return perf.hardest === undefined || !unreviewed;
}

function cardMatches(
  state: CollectionState,
  card: Card,
  note: Note,
  filter: CardFilter,
  categories: CategoryTest | undefined,
  ctx: CardFilterContext,
): boolean {
  return (
    matchesCategories(card, note, categories, ctx) &&
    matchesStates(state, card, filter, ctx) &&
    matchesPerformance(state, card, filter.performance, ctx)
  );
}

/** The card's note when both its deck and its note are active (not archived). */
function activeNoteOf(state: CollectionState, card: Card): Note | undefined {
  const deck = state.decks.get(card.deck_id);
  if (!deck || deck.archived) return undefined;
  const note = state.notes.get(card.note_id);
  return note && !note.archived ? note : undefined;
}

/** A test for ids in `ids`; omitted or empty = every id. */
function idTest(ids: readonly string[] | undefined): (id: string) => boolean {
  if (!ids || ids.length === 0) return () => true;
  const wanted = new Set(ids);
  return (id) => wanted.has(id);
}

/**
 * Cards matching `filter`, in canonical order: hardest-first when `performance.hardest` is set,
 * otherwise by card id. Cards of archived decks / notes never match.
 */
export function filterCards(
  state: CollectionState,
  filter: CardFilter,
  ctx: CardFilterContext,
): Card[] {
  const inDecks = idTest(filter.deckIds);
  const inNotes = idTest(filter.noteIds);
  const categories = filter.categories?.tags.length
    ? compileCategoryCriterion(filter.categories)
    : undefined;
  const matched: Card[] = [];
  for (const card of state.cards.values()) {
    if (!inDecks(card.deck_id) || !inNotes(card.note_id)) continue;
    const note = activeNoteOf(state, card);
    if (!note) continue;
    // Suspended and empty cards are never studied, even when the filter explicitly asks for them.
    if (ctx.excludeSuspended && (card.empty === true || isCardSuspended(state, card.id))) continue;
    if (!cardMatches(state, card, note, filter, categories, ctx)) continue;
    matched.push(card);
  }
  const hardest = filter.performance?.hardest;
  if (hardest !== undefined) {
    matched.sort(compareHardestCards);
    return matched.slice(0, hardest);
  }
  matched.sort((a, b) => compareCodeUnits(a.id, b.id));
  return matched;
}

/** Ids of the cards matching `filter` (see {@link filterCards}). */
export function filterCardIds(
  state: CollectionState,
  filter: CardFilter,
  ctx: CardFilterContext,
): Set<string> {
  return new Set(filterCards(state, filter, ctx).map((c) => c.id));
}
