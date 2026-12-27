import type { KnownEvent } from '@flash/core';
import { retryImport } from '../lazy/retryImport.ts';
import type { AppContextValue } from '../state/AppContext.tsx';

type SampleDecksApp = Pick<AppContextValue, 'getState' | 'getEventFactory' | 'emitEvents'>;

export interface SampleDecksLoaded {
  /** Decks this press put in the list (made, or brought back from the archive). */
  added: number;
  total: number;
  /** Takes away the decks this press added, and nothing else. */
  undo: () => void;
}

/**
 * Settings › "Load Sample Decks". A sample deck already in the list is left alone, so the
 * learner's edits to it stay. Rejects when the sample chunk can't load (offline before it was
 * cached); nothing is added then.
 */
export async function loadSampleDecks(app: SampleDecksApp): Promise<SampleDecksLoaded> {
  const { buildSampleDeckEvents, SAMPLE_DECKS, SAMPLE_SEED_EPOCH_MS, sampleDeckId } =
    await retryImport(() => import('@flash/core/samples'));
  const { getState, getEventFactory, emitEvents } = app;
  const setArchived = (ids: readonly string[], archived: boolean): KnownEvent[] =>
    ids.map((deck_id) =>
      getEventFactory().create('DeckSettingsChanged', { deck_id, archived }, Date.now()),
    );

  const before = getState();
  const decks = SAMPLE_DECKS.map(({ slug }) => ({ slug, id: sampleDeckId(slug) }));
  const missing = decks.filter((d) => !before.decks.has(d.id));
  const made = missing.map((d) => d.id);
  const restored = decks.flatMap((d) => (before.decks.get(d.id)?.archived ? [d.id] : []));
  const shownCourses = new Set(
    [...before.courses.values()].filter((c) => !c.archived).map((c) => c.id),
  );

  const seed =
    missing.length === 0
      ? []
      : buildSampleDeckEvents(getEventFactory(), SAMPLE_SEED_EPOCH_MS, {
          deckSlugs: missing.map((d) => d.slug),
        });
  if (seed.length > 0) emitEvents(seed);
  // A sample deck archived, then deleted, comes back still archived.
  const hidden = [...made, ...restored].filter((id) => getState().decks.get(id)?.archived);
  if (hidden.length > 0) emitEvents(setArchived(hidden, false));

  const undo = () => {
    const state = getState();
    const events: KnownEvent[] = [];
    // A new deck goes for good unless it has been studied meanwhile (another synced device).
    const studied = new Set<string>();
    for (const card of state.cards.values()) {
      if (card.schedule.reps > 0) studied.add(card.deck_id);
    }
    const keep = made.filter((id) => studied.has(id));
    events.push(...setArchived([...restored, ...keep], true));
    for (const deck_id of made) {
      if (studied.has(deck_id)) continue;
      events.push(getEventFactory().create('DeckDeleted', { deck_id }, Date.now()));
    }
    for (const event of seed) {
      if (event.type !== 'CourseChanged' || shownCourses.has(event.payload.course.id)) continue;
      const course = { ...event.payload.course, archived: true };
      events.push(getEventFactory().create('CourseChanged', { course }, Date.now()));
    }
    emitEvents(events);
  };
  return { added: made.length + restored.length, total: decks.length, undo };
}
