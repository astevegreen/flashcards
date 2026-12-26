import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { compareCodeUnits } from '../src/compare.ts';
import { compactAppliedEvents, markEventApplied } from '../src/events/applied-events.ts';
import {
  forEachUnpackedCard,
  packCards,
  packedCardsIntact,
  type PackedCards,
} from '../src/events/card-pack.ts';
import {
  forEachUnpackedFieldHlc,
  packFieldHlcs,
  packedFieldHlcsIntact,
  type PackedFieldHlcs,
} from '../src/events/field-hlc-pack.ts';
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  getTotalAppliedEventCount,
} from '../src/events/replay.ts';
import {
  deserializeCollectionState,
  isFullyPackedSnapshot,
  isPackedSnapshot,
  LOCAL_SNAPSHOT_FORMAT_VERSION,
  localSnapshotKeyOf,
  localSnapshotKeys,
  serializeCollectionState,
  serializeLocalSnapshot,
  type PackedCollectionStateV7,
} from '../src/events/snapshot.ts';
import { createHlcState } from '../src/hlc.ts';
import { deriveCardId, deriveNoteId, uuidv7 } from '../src/ids.ts';
import { BUILTIN_NOTE_TYPE_IDS } from '../src/model/presets.ts';
import type { Card } from '../src/model/types.ts';

const T0 = 1_760_000_000_000;

function makeUuid(n: number): string {
  return `0199${n.toString(16).padStart(4, '0')}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
}

function makeCard(n: number, over: Partial<Card> = {}): Card {
  return {
    id: makeUuid(n * 2 + 1),
    note_id: makeUuid(n * 2 + 2),
    deck_id: `deck-${n % 3}`,
    layout_id: 'layout:vocab-ko:recognition',
    variant: n % 4,
    schedule: {
      due: T0 + n * 86_400_000,
      stability: 3.14159 + n,
      difficulty: 4.5,
      scheduled_days: n,
      learning_steps: n % 2,
      reps: n,
      lapses: n % 3,
      state: (n % 4) as Card['schedule']['state'],
      ...(n % 2 === 0 ? { last_review: T0 - n * 1000, version: 2 } : {}),
    },
    ...(n % 2 === 0 ? { last_reviewed_at: T0 - n * 1000, last_reviewed_tz_offset: 540 } : {}),
    ...(n % 5 === 0 ? { empty: true } : {}),
    ...over,
  };
}

function unpackCardList(packed: PackedCards, owned = false): Card[] {
  const out: Card[] = [];
  forEachUnpackedCard(packed, owned, (c) => out.push(c));
  return out;
}

function unpackFieldHlcRecord(packed: PackedFieldHlcs): Record<string, string> {
  const out: Record<string, string> = {};
  forEachUnpackedFieldHlc(packed, (k, v) => {
    out[k] = v;
  });
  return out;
}

describe('packCards (local snapshot format 8)', () => {
  it('round-trips canonical cards with all optional flags without falling back to raw', () => {
    const cards = new Map<string, Card>();
    for (let i = 9; i >= 0; i--) {
      const c = makeCard(i);
      cards.set(c.id, c);
    }
    const packed = packCards(cards);
    expect(packed.raw).toEqual([]);
    expect(packed.count).toBe(10);
    expect(packedCardsIntact(packed)).toBe(true);
    const restored = unpackCardList(structuredClone(packed), true);
    const expected = [...cards.values()].sort((a, b) => compareCodeUnits(a.id, b.id));
    expect(restored).toEqual(expected);
  });

  it.each<[string, Partial<Card>]>([
    ['non-uuid card id', { id: 'legacy-card-1' }],
    ['non-uuid note id', { note_id: 'legacy-note-1' }],
    ['out-of-range variant', { variant: 70_000 }],
    ['out-of-range tz offset', { last_reviewed_tz_offset: 40_000 }],
    ['extra card key', { extra: 1 } as Partial<Card>],
    [
      'extra schedule key',
      {
        schedule: {
          ...makeCard(1).schedule,
          extra: 9,
        } as Card['schedule'],
      },
    ],
  ])('falls back cleanly to raw for %s while packing canonical neighbors', (_label, over) => {
    const c0 = makeCard(0);
    const odd = makeCard(1, over);
    const c2 = makeCard(2);
    const cards = new Map<string, Card>([
      [c0.id, c0],
      [odd.id, odd],
      [c2.id, c2],
    ]);
    const packed = packCards(cards);
    expect(packed.raw).toHaveLength(1);
    expect(packedCardsIntact(packed)).toBe(true);
    const restored = unpackCardList(structuredClone(packed), false);
    const expected = [...cards.values()].sort((a, b) => compareCodeUnits(a.id, b.id));
    expect(restored).toEqual(expected);
  });

  it('rejects truncated columns and unsorted raw entries in packedCardsIntact', () => {
    const c0 = makeCard(0, { id: 'card-a' });
    const c1 = makeCard(1, { id: 'card-b' });
    const packed = packCards(
      new Map([
        [c0.id, c0],
        [c1.id, c1],
      ]),
    );
    expect(packedCardsIntact(packed)).toBe(true);
    expect(
      packedCardsIntact({ ...packed, columns: { ...packed.columns, flags: new Uint8Array(1) } }),
    ).toBe(false);
    const [r0, r1] = packed.raw;
    expect(r0 && r1 ? packedCardsIntact({ ...packed, raw: [r1, r0] }) : true).toBe(false);
  });

  it.each(['deck', 'layout'] as const)('rejects a %s index that names no value', (column) => {
    const packed = packCards(new Map([0, 1].map((n) => [makeCard(n).id, makeCard(n)])));
    expect(packedCardsIntact(packed)).toBe(true);
    const past = { ...packed.columns, [column]: Uint16Array.from([0, 9]) };
    expect(packedCardsIntact({ ...packed, columns: past })).toBe(false);
    const dictionary = column === 'deck' ? 'decks' : 'layouts';
    expect(packedCardsIntact({ ...packed, [dictionary]: [] })).toBe(false);
  });
});

describe('packFieldHlcs (local snapshot format 8)', () => {
  it('round-trips arbitrary keys (including 0/1 colons, empty and NUL suffixes) and HLCs', async () => {
    const keyArb = fc.oneof(
      fc.constantFrom('bare', 'one:colon', 'note:n1:', 'note:n1:\u0000', 'note:n1:field:word'),
      fc
        .tuple(
          fc.constantFrom('note', 'deck', 'media', 'card'),
          fc.constantFrom('id-1', 'id-2', 'id-3'),
          fc.constantFrom('field:word', 'field:meaning', 'tags', 'deck_id', '', '\u0000'),
        )
        .map(([k, id, s]) => `${k}:${id}:${s}`),
    );
    const hlcArb = fc.oneof(
      fc
        .tuple(
          fc.integer({ min: 0, max: 0x0199_ffff_ffff }),
          fc.integer({ min: 0, max: 0xffff }),
          fc.constantFrom('dev-a', 'dev-b', ''),
        )
        .map(
          ([w, c, d]) =>
            `${w.toString(16).padStart(12, '0')}-${c.toString(16).padStart(4, '0')}-${d}`,
        ),
      fc.constantFrom('legacy-hlc', '0199ABCDEF00-0000-dev', ''),
    );
    await fc.assert(
      fc.property(fc.array(fc.tuple(keyArb, hlcArb), { maxLength: 40 }), (entries) => {
        const map = new Map(entries);
        const packed = packFieldHlcs(map);
        expect(packedFieldHlcsIntact(packed)).toBe(true);
        const restored = unpackFieldHlcRecord(structuredClone(packed));
        expect(restored).toEqual(Object.fromEntries(map));
      }),
      { numRuns: 150 },
    );
  });

  it('rejects mismatched group lengths and unsorted rawHlcs in packedFieldHlcsIntact', () => {
    const packed = packFieldHlcs(
      new Map([
        ['a:1:x', 'odd-a'],
        ['b:2:y', 'odd-b'],
      ]),
    );
    expect(packedFieldHlcsIntact(packed)).toBe(true);
    expect(
      packedFieldHlcsIntact({
        ...packed,
        columns: { ...packed.columns, groupLen: Uint32Array.from([1, 2]) },
      }),
    ).toBe(false);
    const [h0, h1] = packed.rawHlcs;
    expect(h0 && h1 ? packedFieldHlcsIntact({ ...packed, rawHlcs: [h1, h0] }) : true).toBe(false);
  });

  it('rejects a suffix, HLC or device index that names no value', () => {
    const packed = packFieldHlcs(new Map([['note:n1:tags', '0199abcdef00-0000-dev-a']]));
    expect(packedFieldHlcsIntact(packed)).toBe(true);
    const damaged = [
      { suffixIdx: Uint32Array.of(2) },
      { hlcIdx: Uint32Array.of(1) },
      { hlcDevice: Uint16Array.of(1) },
    ];
    for (const column of damaged) {
      const columns = { ...packed.columns, ...column };
      expect(packedFieldHlcsIntact({ ...packed, columns })).toBe(false);
    }
    expect(packedFieldHlcsIntact({ ...packed, devices: [] })).toBe(false);
  });
});

describe('local snapshot format 8 upgrade, rollback keys & shallow serialization (P6)', () => {
  function sampleState() {
    const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
    const deckId = 'deck-v8';
    const noteId = deriveNoteId(deckId, 'n1');
    const cardId = deriveCardId(noteId, 'layout:vocab-ko:recognition', 0);
    const events = [
      factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: 'Korean',
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: T0,
        },
        T0,
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: noteId,
          deck_id: deckId,
          source_key: 'n1',
          fields: { word: '사과', meaning: 'apple' },
          tags: ['fruit'],
        },
        T0 + 1,
      ),
      factory.create(
        'ReviewRecorded',
        {
          review_id: uuidv7(T0 + 2),
          card_id: cardId,
          rating: 3,
          reviewed_at: T0 + 2,
          tz_offset: 540,
          duration_ms: 900,
          answer_mode: 'flip',
          fsrs_params_version: 0,
          resulting_due_at: T0 + 86_400_000,
        },
        T0 + 2,
      ),
    ];
    return { events, state: applyEvents(createEmptyState(), events) };
  }

  it('uses latest-v8 key while keeping latest-v7 and latest in fallback order', () => {
    expect(LOCAL_SNAPSHOT_FORMAT_VERSION).toBe(8);
    expect(localSnapshotKeys()).toEqual(['latest-v8', 'latest-v7', 'latest']);

    const { state } = sampleState();
    const v8 = serializeLocalSnapshot(state, { 'dev-a': 3 });
    const plain = serializeCollectionState(state, { 'dev-a': 3 });
    const v7: PackedCollectionStateV7 = {
      ...plain,
      packedReviews: v8.packedReviews,
    };
    delete (v7 as unknown as { reviewsByCard?: unknown }).reviewsByCard;

    expect(isFullyPackedSnapshot(v8)).toBe(true);
    expect(isPackedSnapshot(v8)).toBe(true);
    expect(localSnapshotKeyOf(v8)).toBe('latest-v8');

    expect(isFullyPackedSnapshot(v7)).toBe(false);
    expect(isPackedSnapshot(v7)).toBe(true);
    expect(localSnapshotKeyOf(v7)).toBe('latest-v7');

    expect(isFullyPackedSnapshot(plain)).toBe(false);
    expect(isPackedSnapshot(plain)).toBe(false);
    expect(localSnapshotKeyOf(plain)).toBe('latest');

    // Hydrating v8, v7, and v6 plain produce identical serialized collections.
    expect(serializeCollectionState(deserializeCollectionState(structuredClone(v8)))).toEqual(
      plain,
    );
    expect(serializeCollectionState(deserializeCollectionState(structuredClone(v7)))).toEqual(
      plain,
    );
  });

  it('serializeCollectionState({ shallow: true }) produces identical JSON to deep serialization', () => {
    const { state } = sampleState();
    const deep = serializeCollectionState(state, { 'dev-a': 3 });
    const shallow = serializeCollectionState(state, { 'dev-a': 3 }, { shallow: true });
    expect(JSON.stringify(shallow)).toBe(JSON.stringify(deep));
  });
});

describe('compactAppliedEvents (P7)', () => {
  it('drops contiguous appliedEventIds into snapshotWatermarks while preserving total count and idempotency', () => {
    const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
    const events = [
      factory.create(
        'DeckCreated',
        {
          deck_id: 'd1',
          name: 'D1',
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: T0,
        },
        T0,
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId('d1', 'k1'),
          deck_id: 'd1',
          source_key: 'k1',
          fields: { word: '물', meaning: 'water' },
          tags: [],
        },
        T0 + 1,
      ),
    ];
    const state = applyEvents(createEmptyState(), events);
    expect(state.appliedEventIds.size).toBe(2);
    expect(compactAppliedEvents(state)).toBe(2);
    expect(state.appliedEventIds.size).toBe(0);
    expect(state.appliedEventOrigins.size).toBe(0);
    expect(state.snapshotWatermarks.get('dev-a')).toBe(2);
    expect(getTotalAppliedEventCount(state)).toBe(2);

    // Re-applying the same events is a no-op thanks to snapshotWatermarks.
    applyEvents(state, events);
    expect(state.appliedEventIds.size).toBe(0);
    expect(getTotalAppliedEventCount(state)).toBe(2);
  });

  it('stops at sequence gaps and preserves seq <= 0 events', () => {
    const state = createEmptyState();
    markEventApplied(state, 'e1', 'dev-a', 1);
    markEventApplied(state, 'e2', 'dev-a', 2);
    markEventApplied(state, 'e4', 'dev-a', 4);
    markEventApplied(state, 'e0', 'dev-a', 0);

    expect(compactAppliedEvents(state)).toBe(2);
    expect(state.snapshotWatermarks.get('dev-a')).toBe(2);
    expect([...state.appliedEventIds].sort(compareCodeUnits)).toEqual(['e0', 'e4']);
    expect(getTotalAppliedEventCount(state)).toBe(4);

    // Once the missing seq 3 arrives, compacting drops both 3 and 4, keeping only seq 0.
    markEventApplied(state, 'e3', 'dev-a', 3);
    expect(compactAppliedEvents(state)).toBe(2);
    expect(state.snapshotWatermarks.get('dev-a')).toBe(4);
    expect([...state.appliedEventIds]).toEqual(['e0']);
    expect(getTotalAppliedEventCount(state)).toBe(5);
  });

  it('preserves total event count when compacting hydrated seenEvents (snapshotSeenEventCount > 0)', () => {
    const base = createEmptyState();
    markEventApplied(base, 'e1', 'dev-a', 1);
    markEventApplied(base, 'e3', 'dev-a', 3);
    const snap = serializeCollectionState(base, { 'dev-a': 1 });
    const hydrated = deserializeCollectionState(structuredClone(snap));
    expect(hydrated.snapshotSeenEventCount).toBe(1);
    expect(getTotalAppliedEventCount(hydrated)).toBe(2);

    // Arrival of gap-filling seq 2 lets compactAppliedEvents fold both 2 and 3 into watermarks.
    markEventApplied(hydrated, 'e2', 'dev-a', 2);
    expect(compactAppliedEvents(hydrated)).toBe(2);
    expect(hydrated.snapshotWatermarks.get('dev-a')).toBe(3);
    expect(hydrated.snapshotSeenEventCount).toBe(0);
    expect(hydrated.snapshotEventCount).toBe(3);
    expect(getTotalAppliedEventCount(hydrated)).toBe(3);
  });
});
