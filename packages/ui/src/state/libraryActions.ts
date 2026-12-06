import {
  FLASH_NAMESPACE_UUID,
  getActiveFsrsParamsVersion,
  getEnabledLayoutsForDeck,
  installDeckPurge,
  resolveDeckFsrsConfig,
  uuidv5,
  uuidv7,
  type Course,
  type KnownEvent,
  type Layout,
} from '@flash/core';
import { useMemo } from 'react';
import {
  enabledIdsForDirection,
  findDirectionLayouts,
  type StudyDirection,
} from '../library/studyDirection.ts';
import { useApp, type AppContextValue } from './AppContext.tsx';

/**
 * Deck, layout, page and course edits. Only Library, Pages, Courses and the import panels use
 * them, so they live here instead of in AppContext, which the study screen loads (§8). Each one
 * reads the live collection and appends its events through `emitEvents`, as AppContext's own do.
 */
export interface LibraryActions {
  upsertLayout: (layout: Layout, enableOnDeckId?: string) => void;
  upsertPage: (input: {
    pageId?: string;
    slug: string;
    title: string;
    markdown: string;
    lang?: string;
    tags: string[];
  }) => string;
  markPageRead: (pageId: string) => void;
  upsertCourse: (course: Course) => void;
  createDeck: (name: string, noteTypeId: string, language: string) => string;
  toggleDeckLayout: (deckId: string, layoutId: string) => void;
  /**
   * Sets which of the deck's Recognition / Production cards are studied (`studyDirection.ts`).
   * Only `enabled_layout_ids` changes, so each card keeps its review history and schedule.
   */
  setStudyDirection: (deckId: string, direction: StudyDirection) => void;
  /** Re-applies the deck's current FSRS params to every past review (§4.1 explicit reschedule). */
  rescheduleDeck: (deckId: string) => void;
  /**
   * Deletes the deck for good (`DeckDeleted`): its notes, cards and review history go on every
   * device, and no older event brings them back. Linking the same Sheet again or reimporting
   * makes a fresh deck. A sibling of AppContext's `updateDeckSettings`, kept here so the purge
   * it loads stays out of the study screen (§8).
   */
  deleteDeck: (deckId: string) => void;
}

type LibraryActionsApp = Pick<
  AppContextValue,
  'getEventFactory' | 'getState' | 'emitEvents' | 'updateDeckSettings'
>;

function createLibraryActions(app: LibraryActionsApp): LibraryActions {
  const { getEventFactory, getState, emitEvents, updateDeckSettings } = app;
  return {
    upsertLayout(layout, enableOnDeckId) {
      const factory = getEventFactory();
      const st = getState();
      const nowMs = Date.now();
      const events: KnownEvent[] = [factory.create('LayoutChanged', { layout }, nowMs)];
      const deck = enableOnDeckId ? st.decks.get(enableOnDeckId) : undefined;
      if (enableOnDeckId && deck) {
        const currentEnabled = getEnabledLayoutsForDeck(st, deck).map((l) => l.id);
        if (!currentEnabled.includes(layout.id)) {
          events.push(
            factory.create(
              'DeckSettingsChanged',
              {
                deck_id: enableOnDeckId,
                settings: { enabled_layout_ids: [...currentEnabled, layout.id] },
              },
              nowMs,
            ),
          );
        }
      }
      emitEvents(events);
    },

    upsertPage(input) {
      const factory = getEventFactory();
      const nowMs = Date.now();
      const cleanSlug =
        trimDashes(
          input.slug
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af-]+/g, '-'),
        ) || 'page';
      const pageId =
        input.pageId ?? uuidv5(FLASH_NAMESPACE_UUID, `page:native:${cleanSlug}:${uuidv7(nowMs)}`);
      const ev = factory.create(
        'PageUpserted',
        {
          page_id: pageId,
          slug: cleanSlug,
          title: input.title.trim() || cleanSlug,
          markdown: input.markdown,
          ...(input.lang ? { lang: input.lang } : {}),
          tags: input.tags,
          source: { kind: 'native', last_synced_at: nowMs },
        },
        nowMs,
      );
      emitEvents([ev]);
      return pageId;
    },

    markPageRead(pageId) {
      const nowMs = Date.now();
      emitEvents([
        getEventFactory().create('PageRead', { page_id: pageId, read_at: nowMs }, nowMs),
      ]);
    },

    upsertCourse(course) {
      emitEvents([getEventFactory().create('CourseChanged', { course }, Date.now())]);
    },

    createDeck(name, noteTypeId, language) {
      const factory = getEventFactory();
      const nowMs = Date.now();
      const deckId = uuidv5(FLASH_NAMESPACE_UUID, `${name}:${nowMs}:${uuidv7(nowMs)}`);
      const ev = factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: name.trim(),
          note_type_id: noteTypeId,
          language,
          source: { kind: 'native' },
          created_at: nowMs,
        },
        nowMs,
      );
      emitEvents([ev]);
      return deckId;
    },

    toggleDeckLayout(deckId, layoutId) {
      const st = getState();
      const deck = st.decks.get(deckId);
      if (!deck) return;
      const currentEnabled = getEnabledLayoutsForDeck(st, deck).map((l) => l.id);
      let nextIds: string[];
      if (currentEnabled.includes(layoutId)) {
        if (currentEnabled.length <= 1) return; // Always keep at least 1 layout active
        nextIds = currentEnabled.filter((id) => id !== layoutId);
      } else {
        nextIds = [...currentEnabled, layoutId];
      }
      updateDeckSettings(deckId, { settings: { enabled_layout_ids: nextIds } });
    },

    setStudyDirection(deckId, direction) {
      const st = getState();
      const deck = st.decks.get(deckId);
      if (!deck) return;
      const pair = findDirectionLayouts(
        [...st.layouts.values()].filter((l) => l.note_type_id === deck.note_type_id),
      );
      if (!pair) return;
      const current = getEnabledLayoutsForDeck(st, deck).map((l) => l.id);
      const nextIds = enabledIdsForDirection(current, pair, direction);
      if (nextIds) updateDeckSettings(deckId, { settings: { enabled_layout_ids: nextIds } });
    },

    rescheduleDeck(deckId) {
      const factory = getEventFactory();
      const st = getState();
      const deck = st.decks.get(deckId);
      if (!deck) return;
      const nowMs = Date.now();
      const current = resolveDeckFsrsConfig(st, deckId, nowMs);
      const ev = factory.create(
        'DeckFSRSParamsChanged',
        {
          deck_id: deckId,
          params_version: getActiveFsrsParamsVersion(st, deckId) + 1,
          effective_from: nowMs,
          params: { ...current, request_retention: deck.settings.target_retention },
          reschedule_existing: true,
        },
        nowMs,
      );
      emitEvents([ev]);
    },

    deleteDeck(deckId) {
      if (!getState().decks.has(deckId)) return;
      // Replay keeps a delete in `unknownEvents` until the purge is installed (deck-tombstone.ts).
      installDeckPurge();
      emitEvents([getEventFactory().create('DeckDeleted', { deck_id: deckId }, Date.now())]);
    },
  };
}

/** {@link LibraryActions} bound to the app; a new set only when `emitEvents` changes. */
export function useLibraryActions(): LibraryActions {
  const { getEventFactory, getState, emitEvents, updateDeckSettings } = useApp();
  return useMemo(
    () => createLibraryActions({ getEventFactory, getState, emitEvents, updateDeckSettings }),
    [getEventFactory, getState, emitEvents, updateDeckSettings],
  );
}

/** Drops leading and trailing dashes with a plain scan (no backtracking pattern). */
function trimDashes(slug: string): string {
  let start = 0;
  let end = slug.length;
  while (start < end && slug[start] === '-') start++;
  while (end > start && slug[end - 1] === '-') end--;
  return slug.slice(start, end);
}
