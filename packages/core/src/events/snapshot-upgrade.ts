import type { EventPayloadMap, KnownEvent, UnknownEvent } from './types.ts';
import { isApplicableEvent } from './validate.ts';
import { hasOptionalCardRules } from '../model/optional-cards.ts';
import {
  applyEvents,
  applyMediaRemoved,
  applySourceUnlinkedAt,
  DECK_SETTING_KEYS,
  getEnabledLayoutsForDeck,
  planNoteCards,
  rebuildCardsForNote,
  ruleLayoutsForDeck,
  type CollectionState,
} from './replay.ts';
import { forgetAppliedEvent } from './applied-events.ts';
import { applyStarterNoteUpgrades, starterUpgradedNoteIds } from './starter-upgrades.ts';
import { applySuspensionRegister, isSuspensionEventType } from './suspension.ts';
import {
  applyTagAddRegisters,
  canonicalizeNoteTags,
  NOTE_TAGS_ADDED,
  tagAddIndex,
} from './tag-adds.ts';

/*
 * Snapshot hydration upgrades (older snapshot formats). Only `snapshot.ts` uses them, so they live
 * here instead of in `replay.ts`, `suspension.ts` and `tag-adds.ts`, which the study screen needs:
 * that keeps them out of the initial study-screen chunk (§8).
 */

/**
 * A build that predates `DeckDeleted` kept it in `unknownEvents` and went on applying every other
 * event, so its snapshot holds the full state with no tombstone. Applies each such delete now (a
 * copy with `seq` 0, so the snapshot watermark does not skip it): a delete only sets a tombstone
 * that hides what it covers, so this equals a full replay. The event count stays as it was.
 */
export function applyDeckDeletesFromUnknown(state: CollectionState): void {
  const deletes = state.unknownEvents.filter(
    (ev) => ev.type === 'DeckDeleted' && isApplicableEvent(ev as KnownEvent),
  );
  if (deletes.length === 0) return;
  state.unknownEvents = state.unknownEvents.filter((ev) => !deletes.includes(ev));
  // Older builds wrote no `seenEvents`, so none of these ids is seeded there. One that is (a
  // snapshot built otherwise) was applied by a build that knew `DeckDeleted`: leave it applied and
  // counted (`snapshotSeenEventCount` stays right).
  const fresh = deletes.filter((ev) => !state.appliedEventIds.has(ev.id));
  applyEvents(
    state,
    fresh.map((ev) => ({ ...ev, seq: 0 })),
  );
  for (const ev of fresh) forgetAppliedEvent(state, ev.id);
}

/**
 * Re-derives, after snapshot hydration, the cards of every note in a deck with a rule layout
 * whose stored cards differ from what replay would derive. A snapshot saved by a build that
 * predates optional cards keeps a synced `required_field` on the layout but derived every card;
 * this makes hydrating it equal to a full replay. Snapshots of this build already match, so the
 * pass only compares card ids and `empty` flags. No-op when no layout has a rule.
 */
export function canonicalizeOptionalCards(state: CollectionState): void {
  if (!hasOptionalCardRules(state.layouts.values())) return;
  const sets = {
    replayedCards: new Set<string>(),
    changedCards: new Set<string>(),
    removedCards: new Set<string>(),
  };
  for (const deck of state.decks.values()) {
    if (deck.archived || ruleLayoutsForDeck(state, deck).length === 0) continue;
    const enabledLayouts = getEnabledLayoutsForDeck(state, deck);
    for (const noteId of state.noteIdsByDeck.get(deck.id) ?? []) {
      const note = state.notes.get(noteId);
      if (!note || note.archived || note.deck_id !== deck.id) continue;
      const planned = planNoteCards(state, note, enabledLayouts);
      const stored = state.cardIdsByNote.get(note.id);
      const matches =
        (stored?.size ?? 0) === planned.length &&
        planned.every(
          (p) =>
            stored?.has(p.cardId) === true &&
            (state.cards.get(p.cardId)?.empty === true) === p.empty,
        );
      if (!matches) {
        rebuildCardsForNote(
          state,
          note.id,
          sets.changedCards,
          sets.removedCards,
          sets.replayedCards,
        );
      }
    }
  }
}

/**
 * Upgrade path for snapshots written by builds that predate `SourceUnlinked`: they kept those
 * events in `unknownEvents` (below the snapshot watermark, never replayed again). Applies them
 * and returns the events that remain unknown.
 */
export function foldSourceUnlinkedFromUnknown(
  state: CollectionState,
  unknownEvents: readonly UnknownEvent[],
): UnknownEvent[] {
  const remaining: UnknownEvent[] = [];
  for (const ev of unknownEvents) {
    if (ev.type === 'SourceUnlinked') {
      applySourceUnlinkedAt(state, ev.payload, ev.hlc);
    } else {
      remaining.push(ev);
    }
  }
  return remaining;
}

/** Applies `MediaRemoved` events a snapshot from an older build kept as unknown. */
export function foldMediaRemovedFromUnknown(
  state: CollectionState,
  unknownEvents: readonly UnknownEvent[],
): UnknownEvent[] {
  const remaining: UnknownEvent[] = [];
  for (const ev of unknownEvents) {
    if (ev.type === 'MediaRemoved' && ev.payload !== null && typeof ev.payload === 'object') {
      applyMediaRemoved(
        {
          state,
          hlc: ev.hlc,
          dirtyCards: new Set(),
          newReviewsFrom: new Map(),
          dirtyDecks: new Set(),
          dirtyNotes: new Set(),
        },
        ev.payload as EventPayloadMap['MediaRemoved'],
      );
    } else {
      remaining.push(ev);
    }
  }
  return remaining;
}

/**
 * Upgrade path for snapshots written by builds that predate suspension: such builds kept
 * `CardSuspended` / `CardUnsuspended` in `unknownEvents` (their segments are below the snapshot
 * watermark, so they will never be replayed again). Folds them into the registers and returns
 * the events that remain unknown to this build.
 */
export function foldSuspensionEventsFromUnknown(
  fieldHlcs: Map<string, string>,
  unknownEvents: readonly UnknownEvent[],
): UnknownEvent[] {
  const remaining: UnknownEvent[] = [];
  for (const ev of unknownEvents) {
    if (isSuspensionEventType(ev.type)) {
      applySuspensionRegister(fieldHlcs, ev.type, ev.payload, ev.hlc);
    } else {
      remaining.push(ev);
    }
  }
  return remaining;
}

/**
 * Re-derives `note.tags` for every note that has an add register. Hydration runs this because a
 * snapshot written by an older build may carry the registers verbatim in `fieldHlcs` while that
 * build rewrote `note.tags` on a later `NoteUpserted` without knowing the add (newer than the tags
 * register, so it should still show). One pass over the add index.
 */
export function canonicalizeAllTagAddNotes(state: CollectionState): void {
  for (const noteId of tagAddIndex(state).keys()) {
    const note = state.notes.get(noteId);
    if (note) canonicalizeNoteTags(state, note);
  }
}

/**
 * Re-applies retained `StarterNoteUpgraded` events to their notes (see ./starter-upgrades.ts). A
 * snapshot written by a build that predates them keeps the events but still shows the old
 * starter text; this makes hydrating it equal to a full replay. A no-op on this build's snapshots.
 */
export function canonicalizeAllStarterUpgradeNotes(state: CollectionState): void {
  const sets = {
    replayedCards: new Set<string>(),
    changedCards: new Set<string>(),
    removedCards: new Set<string>(),
  };
  for (const noteId of starterUpgradedNoteIds(state)) {
    const note = state.notes.get(noteId);
    if (note && applyStarterNoteUpgrades(state, note)) {
      rebuildCardsForNote(state, noteId, sets.changedCards, sets.removedCards, sets.replayedCards);
    }
  }
}

/**
 * Upgrade path for snapshots written by builds that predate `NoteTagsAdded`: they kept those
 * events in `unknownEvents` (below the snapshot watermark, never replayed again). Folds them into
 * the add registers and the notes' tags, and returns the events that remain unknown.
 */
export function foldTagAddEventsFromUnknown(
  state: CollectionState,
  unknownEvents: readonly UnknownEvent[],
): UnknownEvent[] {
  const remaining: UnknownEvent[] = [];
  const touched = new Set<string>();
  for (const ev of unknownEvents) {
    if (ev.type !== NOTE_TAGS_ADDED) {
      remaining.push(ev);
      continue;
    }
    const applied = applyTagAddRegisters(state, ev.payload, ev.hlc);
    if (applied) touched.add(applied.noteId);
  }
  for (const noteId of touched) {
    const note = state.notes.get(noteId);
    if (note) canonicalizeNoteTags(state, note);
  }
  return remaining;
}

/**
 * Upgrade path for snapshots older than format 3 (#146), whose `deck:<id>:settings:<key>` register
 * may hold a `DeckCreated`'s HLC. Only creates write `deck:<id>:note_type_id`, so it holds the
 * latest create's HLC; a settings register with that same HLC came from that create (event HLCs
 * are unique). Each such register moves to `deck:<id>:created:<key>`, which is what a full replay
 * writes, so a later lower-HLC `DeckSettingsChanged` or a newer create still wins.
 *
 * This is the best the snapshot allows, not an exact answer. A settings register from an *older*
 * create (the latest one didn't carry the key) has no HLC to match and stays a change, and a
 * change that a newer create beat under the old rule left no value behind. Both keep a setting the
 * device already showed until the deck's next settings change; replaying the full log (see
 * `snapshotLacksDeckSettingsRecords`) is exact. A no-op on snapshots without such registers.
 */
export function restoreDeckCreateSettingsRecords(state: CollectionState): void {
  for (const deckId of state.decks.keys()) {
    const createdAt = state.fieldHlcs.get(`deck:${deckId}:note_type_id`);
    if (createdAt === undefined) continue;
    for (const key of DECK_SETTING_KEYS) {
      const changed = `deck:${deckId}:settings:${key}`;
      if (state.fieldHlcs.get(changed) !== createdAt) continue;
      state.fieldHlcs.delete(changed);
      state.fieldHlcs.set(`deck:${deckId}:created:${key}`, createdAt);
    }
  }
}
