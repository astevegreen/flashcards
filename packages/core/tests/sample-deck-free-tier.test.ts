import { describe, expect, it } from 'vitest';
import {
  canCreateOrImportDeck,
  createFreeTierEntitlement,
  freeTierDeckCount,
  isStarterDeck,
} from '../src/license/index.ts';
import { applyEvents, createEventFactory, createHlcState, replayAllEvents } from '../src/index.ts';
import {
  buildSampleDeckEvents,
  SAMPLE_DECKS,
  SAMPLE_SEED_EPOCH_MS,
  sampleDeckId,
} from '../src/samples/decks.ts';
import { isSampleDeck, SAMPLE_DECK_SLUGS } from '../src/starters/marker.ts';

// RL-11: the built-in sample decks came with the app, so they don't use up the free deck.
describe('sample decks and the free tier', () => {
  const free = createFreeTierEntitlement();
  let now = SAMPLE_SEED_EPOCH_MS;
  const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', 0));

  function ownDeck(state: ReturnType<typeof replayAllEvents>, id: string): void {
    now += 1_000;
    applyEvents(state, [
      factory.create(
        'DeckCreated',
        { deck_id: id, name: id, note_type_id: 'preset:vocab-ko', language: 'ko', created_at: now },
        now,
      ),
    ]);
  }

  const canAddOne = (state: ReturnType<typeof replayAllEvents>) =>
    canCreateOrImportDeck(freeTierDeckCount(state.decks.values()), free).allowed;

  it('names every sample deck in the marker list', () => {
    expect(new Set(SAMPLE_DECK_SLUGS)).toEqual(new Set(SAMPLE_DECKS.map((d) => d.slug)));
    expect(SAMPLE_DECK_SLUGS).toHaveLength(SAMPLE_DECKS.length);
    for (const { slug } of SAMPLE_DECKS) {
      expect(isSampleDeck({ id: sampleDeckId(slug) })).toBe(true);
    }
    expect(isSampleDeck({ id: 'own-1' })).toBe(false);
    expect(isSampleDeck({})).toBe(false);
  });

  it('lets a learner who loaded every sample deck create one deck of their own, not two', () => {
    const state = replayAllEvents(buildSampleDeckEvents(factory, now));
    expect(state.decks.size).toBe(SAMPLE_DECKS.length);
    for (const deck of state.decks.values()) expect(isStarterDeck(deck)).toBe(true);
    expect(freeTierDeckCount(state.decks.values())).toBe(0);
    expect(canAddOne(state)).toBe(true);

    ownDeck(state, 'own-1');
    expect(canAddOne(state)).toBe(false);
  });

  it('lets a learner whose onboarding deck is a sample deck create one deck of their own', () => {
    // A language with no curated starter deck (ja, en) seeds one sample deck at onboarding.
    const state = replayAllEvents(
      buildSampleDeckEvents(factory, now, { deckSlugs: ['sample-ja-vocab'] }),
    );
    expect(state.decks.size).toBe(1);
    expect(canAddOne(state)).toBe(true);
    ownDeck(state, 'own-1');
    expect(canAddOne(state)).toBe(false);
  });

  it('keeps an edited sample deck free (it is known by id, not by source)', () => {
    const state = replayAllEvents(buildSampleDeckEvents(factory, now));
    const deckId = sampleDeckId('sample-ko-vocab');
    now += 1_000;
    applyEvents(state, [
      factory.create('DeckSettingsChanged', { deck_id: deckId, name: 'Mine now' }, now),
    ]);
    expect(isStarterDeck(state.decks.get(deckId) ?? {})).toBe(true);
    expect(freeTierDeckCount(state.decks.values())).toBe(0);
  });
});
