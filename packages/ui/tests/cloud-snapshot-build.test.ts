import {
  applyEvents,
  applyEventsWithDiff,
  buildSampleDeckEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  deserializeCollectionState,
  getTotalAppliedEventCount,
  serializeCollectionState,
  type CollectionState,
  type FlashEvent,
  type ReviewRating,
  type SerializedCollectionState,
} from '@flash/core';
import { describe, expect, it } from 'vitest';
import { buildCloudSnapshotState } from '../src/state/syncRunner.ts';

const T0 = Date.UTC(2026, 11, 9, 9, 0, 0);
const DAY = 86_400_000;

const nth = <T>(items: readonly T[], i: number): T => {
  const item = items[i];
  if (item === undefined) throw new Error(`no item ${i}`);
  return item;
};

/** What the sync runner built before the single-serialize shortcut, kept here as the reference. */
function legacyBuild(
  live: CollectionState,
  watermarks: Record<string, number>,
  pulled: readonly FlashEvent[],
  hydrated?: SerializedCollectionState,
) {
  const snapState = deserializeCollectionState(
    hydrated ?? serializeCollectionState(live, watermarks),
  );
  if (pulled.length > 0) applyEventsWithDiff(snapState, pulled);
  return {
    state: serializeCollectionState(snapState, watermarks),
    totalEvents: getTotalAppliedEventCount(snapState),
    watermarks,
  };
}

/**
 * A collection with most of what a snapshot carries: sample decks, a lesson page and course,
 * reviews and an undo, an archived note, a suspension, a set-union tag add, TTS media, preferences,
 * a log-retained study event, and events from two devices (so some sit past the watermarks).
 */
function richCollection(): { live: CollectionState; local: FlashEvent[]; remote: FlashEvent[] } {
  const fa = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const fb = createEventFactory('dev-b', 0, createHlcState('dev-b', T0 + 10));
  const local: FlashEvent[] = [...buildSampleDeckEvents(fa, T0)];
  const seeded = applyEvents(createEmptyState(), local);
  const cardIds = [...seeded.cards.keys()].slice(0, 6);
  const noteIds = [...seeded.notes.keys()];
  const review = (f: typeof fa, cardId: string, i: number, at: number) =>
    f.create(
      'ReviewRecorded',
      {
        review_id: `rev-${f === fa ? 'a' : 'b'}-${i}`,
        card_id: cardId,
        rating: ((i % 4) + 1) as ReviewRating,
        reviewed_at: at,
        tz_offset: 0,
        duration_ms: 900,
        answer_mode: 'flip',
        fsrs_params_version: 0,
        resulting_due_at: at + DAY,
      },
      at,
    );
  cardIds.forEach((cid, i) => local.push(review(fa, cid, i, T0 + DAY + i)));
  local.push(
    fa.create('ReviewUndone', { review_id: 'rev-a-0' }, T0 + DAY + 100),
    fa.create('NoteArchived', { note_id: nth(noteIds, 1) }, T0 + DAY + 101),
    fa.create('CardSuspended', { card_id: nth(cardIds, 2), reason: 'manual' }, T0 + DAY + 102),
    fa.create('NoteTagsAdded', { note_id: nth(noteIds, 0), tags: ['leech'] }, T0 + DAY + 103),
    fa.create(
      'MediaAdded',
      {
        media: {
          hash: 'ab'.repeat(32),
          ext: 'mp3',
          mime: 'audio/mpeg',
          size: 1234,
          tts_key: 'k1',
          tts_lang_key: 'l1',
        },
      },
      T0 + DAY + 104,
    ),
    fa.create('PreferencesChanged', { preferences: { rating_button_mode: '2' } }, T0 + DAY + 105),
    fa.create('StudySetSaved', { set_id: 'set-1', name: 'Set', filter: {} }, T0 + DAY + 106),
  );
  const remote = cardIds.map((cid, i) => review(fb, cid, i, T0 + 2 * DAY + i));
  const live = applyEvents(createEmptyState(), [...local, ...remote.slice(0, 3)]);
  return { live, local, remote };
}

describe('buildCloudSnapshotState', () => {
  const { live, local, remote } = richCollection();
  // The pre-sync watermarks: dev-b's events past them stay listed as seen.
  const watermarks = { 'dev-a': local.length, 'dev-b': 1 };

  it('with nothing pulled and no hydrated snapshot, equals the old serialize round trip', () => {
    const built = buildCloudSnapshotState(live, watermarks, []);
    const legacy = legacyBuild(live, watermarks, []);
    expect(built).toEqual(legacy);
    expect(built.totalEvents).toBe(getTotalAppliedEventCount(live));
    expect(built.state.seenEvents?.length).toBeGreaterThan(0);
  });

  it('still serializes from a fresh copy, not the live objects', () => {
    const built = buildCloudSnapshotState(live, watermarks, []);
    const note = nth(built.state.notes, 0);
    expect(note).not.toBe(live.notes.get(note.id));
    expect(note.fields).not.toBe(live.notes.get(note.id)?.fields);
  });

  it('leaves the live records as they were when pulled events change the snapshot', () => {
    const before = structuredClone(serializeCollectionState(live, watermarks));
    const built = buildCloudSnapshotState(live, watermarks, remote.slice(3));
    expect(built.totalEvents).toBeGreaterThan(getTotalAppliedEventCount(live));
    expect(serializeCollectionState(live, watermarks)).toEqual(before);
    for (const card of built.state.cards) {
      expect(card.schedule).not.toBe(live.cards.get(card.id)?.schedule);
    }
  });

  it('with pulled events, or a hydrated snapshot, builds as before', () => {
    const pulled = remote.slice(3);
    expect(buildCloudSnapshotState(live, watermarks, pulled)).toEqual(
      legacyBuild(live, watermarks, pulled),
    );
    const hydrated = serializeCollectionState(live, watermarks);
    expect(buildCloudSnapshotState(live, watermarks, pulled, hydrated)).toEqual(
      legacyBuild(live, watermarks, pulled, hydrated),
    );
    expect(buildCloudSnapshotState(live, watermarks, [], hydrated)).toEqual(
      legacyBuild(live, watermarks, [], hydrated),
    );
  });
});
