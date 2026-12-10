import { describe, expect, it } from 'vitest';
import { makeReviewFixture, type ReviewFixture } from './helpers/review-fixture.ts';
import { compareCodeUnits } from '../src/compare.ts';
import type { KnownEvent } from '../src/events/types.ts';
import { deriveCardId, deriveNoteId, FLASH_NAMESPACE_UUID, uuidv5 } from '../src/ids.ts';
import { buildPracticeQueue } from '../src/study/custom-study.ts';
import { filterCards } from '../src/study/filter.ts';

/**
 * Issue #266: custom study's sibling burying (`cardsReviewedTodayByNote`) and the Again-count
 * filters (`countAgain`) read only the reviews a deck delete left active (`isReviewActive`). A
 * deck deleted, then created again with its note linked back, keeps only the reviews after the
 * delete, so a review from before it neither buries a sibling today nor counts as an Again.
 */

const MIN = 60_000;
const DAY = 86_400_000;
const KST = 540;
/** 2026-03-10 12:00 KST, well after the 04:00 rollover. */
const NOW = Date.UTC(2026, 2, 10, 3, 0, 0);
const KO_DECK = uuidv5(FLASH_NAMESPACE_UUID, 'sample-ko-vocab');
const REC = 'layout:vocab-ko:recognition';
const PROD = 'layout:vocab-ko:production';
const NOTE = deriveNoteId(KO_DECK, 'ko-1');
const card = (layout: string) => deriveCardId(NOTE, layout, 0);
const SCOPE = { nowMs: NOW, tzOffsetMinutes: KST };

function eventOf<T extends KnownEvent['type']>(
  fx: ReviewFixture,
  type: T,
  match: (ev: Extract<KnownEvent, { type: T }>) => boolean,
): Extract<KnownEvent, { type: T }> {
  const found = fx.events.find(
    (ev): ev is Extract<KnownEvent, { type: T }> =>
      ev.type === type && match(ev as Extract<KnownEvent, { type: T }>),
  );
  if (!found) throw new Error(`no ${type} in the sample`);
  return found;
}

/**
 * Deletes the Korean deck at `at`, creates it again (Production on, as before) and links note 1
 * back to it: the deck and that note show again, with only the reviews after the delete.
 */
function deleteAndRelink(fx: ReviewFixture, at: number): void {
  const created = eventOf(fx, 'DeckCreated', (ev) => ev.payload.deck_id === KO_DECK);
  const upserted = eventOf(fx, 'NoteUpserted', (ev) => ev.payload.note_id === NOTE);
  const settings = eventOf(fx, 'DeckSettingsChanged', (ev) => ev.payload.deck_id === KO_DECK);
  fx.events.push(
    fx.factory.create('DeckDeleted', { deck_id: KO_DECK }, at),
    fx.factory.create('DeckCreated', { ...created.payload, created_at: at + 1 }, at + 1),
    fx.factory.create('DeckSettingsChanged', settings.payload, at + 2),
    fx.factory.create('NoteUpserted', upserted.payload, at + 3),
  );
}

/**
 * The note's two cards in practice order (by card id): with neither reviewed today the queue takes
 * `first`; a review of `second` today buries `first`, so the queue takes `second` instead.
 */
const [FIRST, SECOND] = [card(REC), card(PROD)].sort(compareCodeUnits) as [string, string];
const PRACTICE = { ...SCOPE, filter: { deckIds: [KO_DECK] }, sessionId: 'session-1' };

const practicedCardOfNote = (fx: ReviewFixture) =>
  buildPracticeQueue(fx.state(), PRACTICE)
    .queue.filter((c) => c.note_id === NOTE)
    .map((c) => c.id);

describe('reviews from before a deck delete, once the deck is back (#266)', () => {
  it('a review today before the delete buries no sibling in practice', () => {
    const fx = makeReviewFixture({ withProduction: true });
    fx.review(SECOND, 3, NOW - 2 * 60 * MIN);
    deleteAndRelink(fx, NOW - 60 * MIN);
    const state = fx.state();
    expect(state.decks.has(KO_DECK)).toBe(true);
    expect(state.notes.get(NOTE)?.deck_id).toBe(KO_DECK);

    expect(practicedCardOfNote(fx)).toEqual([FIRST]);
  });

  it('a review today after the relink still buries the sibling (control)', () => {
    const fx = makeReviewFixture({ withProduction: true });
    deleteAndRelink(fx, NOW - 2 * 60 * MIN);
    fx.review(SECOND, 3, NOW - 60 * MIN);
    expect(practicedCardOfNote(fx)).toEqual([SECOND]);
  });

  it('an Again from before the delete counts for neither minAgainCount nor failedWithinDays', () => {
    const fx = makeReviewFixture({ withProduction: true });
    fx.review(card(REC), 1, NOW - DAY);
    deleteAndRelink(fx, NOW - 60 * MIN);
    const state = fx.state();
    expect(state.cards.has(card(REC))).toBe(true);

    const ids = (performance: { minAgainCount?: number; failedWithinDays?: number }) =>
      filterCards(state, { deckIds: [KO_DECK], performance }, SCOPE).map((c) => c.id);
    expect(ids({ minAgainCount: 1 })).not.toContain(card(REC));
    expect(ids({ failedWithinDays: 7 })).not.toContain(card(REC));
  });

  it('an Again after the relink counts (control)', () => {
    const fx = makeReviewFixture({ withProduction: true });
    deleteAndRelink(fx, NOW - DAY - 60 * MIN);
    fx.review(card(REC), 1, NOW - DAY);
    const state = fx.state();

    const ids = (performance: { minAgainCount?: number; failedWithinDays?: number }) =>
      filterCards(state, { deckIds: [KO_DECK], performance }, SCOPE).map((c) => c.id);
    expect(ids({ minAgainCount: 1 })).toContain(card(REC));
    expect(ids({ failedWithinDays: 7 })).toContain(card(REC));
  });
});
