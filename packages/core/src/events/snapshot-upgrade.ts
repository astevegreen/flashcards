import type { EventPayloadMap, UnknownEvent } from './types.ts';
import {
  applyDeckDeleted,
  createDeckPurgeWork,
  installDeckPurge,
  purgeDeletedDecks,
} from './deck-purge.ts';
import { hasOptionalCardRules } from '../model/optional-cards.ts';
import {
  applyMediaRemoved,
  applySourceUnlinkedAt,
  DECK_SETTING_KEYS,
  getEnabledLayoutsForDeck,
  planNoteCards,
  rebuildCardsForDeck,
  rebuildCardsForNote,
  ruleLayoutsForDeck,
  type CollectionState,
} from './replay.ts';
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
 * Applies the `DeckDeleted` events in `state.unknownEvents` (kept by a build that predates them,
 * or by this one before the purge was installed): raises each tombstone, purges what lies below it
 * (including older events that build applied after the delete, and retained ones) and re-derives
 * the cards it touched, as a full replay would (`deck-purge.ts`). Installs the purge, so the
 * hydrated state replays later deletes too.
 */
export function foldDeckDeletedFromUnknown(state: CollectionState): void {
  installDeckPurge();
  const work = createDeckPurgeWork();
  const remaining: UnknownEvent[] = [];
  for (const ev of state.unknownEvents) {
    const deckId = (ev.payload as { deck_id?: unknown } | null)?.deck_id;
    if (ev.type === 'DeckDeleted' && ev.v <= 1 && typeof deckId === 'string' && deckId !== '') {
      applyDeckDeleted(state, deckId, ev.hlc, work);
    } else {
      remaining.push(ev);
    }
  }
  if (work.decks.size === 0) return;
  state.unknownEvents = remaining;
  const dirtyDecks = new Set<string>();
  const dirtyNotes = new Set<string>();
  purgeDeletedDecks(state, work, dirtyDecks, dirtyNotes);
  const sets = [new Set<string>(), new Set<string>(), new Set<string>()] as const;
  for (const deckId of dirtyDecks) rebuildCardsForDeck(state, deckId, ...sets);
  for (const noteId of dirtyNotes) rebuildCardsForNote(state, noteId, ...sets);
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
