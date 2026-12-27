import type { KnownEvent } from '@flash/core';
import { retryImport } from '../lazy/retryImport.ts';
import type { AppContextValue } from '../state/AppContext.tsx';

type SampleDecksApp = Pick<AppContextValue, 'getState' | 'getEventFactory' | 'emitEvents'>;

export interface SampleDecksLoaded {
  /** Decks this press put in the list (made, or brought back from the archive). */
  added: number;
  total: number;
  /** Whether this press put the sample course in the list; Undo leaves it there. */
  courseAdded: boolean;
  /**
   * Archives the decks this press added, and nothing else. Never deletes: every device gives a
   * sample deck the same id, so a deletion would also reach the answers and own cards that another
   * device keeps in its copy, perhaps one this device has not synced with yet. The sample course stays for the same reason:
   * the app has no way to bring an archived course back.
   */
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

  return {
    added: made.length + restored.length,
    total: decks.length,
    courseAdded: seed.some(
      (e) => e.type === 'CourseChanged' && !shownCourses.has(e.payload.course.id),
    ),
    undo: () => emitEvents(setArchived([...made, ...restored], true)),
  };
}
