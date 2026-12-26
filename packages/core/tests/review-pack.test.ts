import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { ReviewLog } from '../src/events/review-log.ts';
import {
  PackedReviewIndex,
  PackedReviewRows,
  packedReviewsIntact,
  packReviews,
  REVIEW_COLUMN_NAMES,
  type PackedReviews,
} from '../src/events/review-pack.ts';
import {
  deserializeCollectionState,
  serializeCollectionState,
  serializeLocalSnapshot,
} from '../src/events/snapshot.ts';
import { createEmptyState } from '../src/events/replay.ts';
import type { ReviewRecord } from '../src/model/types.ts';

const T0 = 1_760_000_000_000;

function uuid(n: number): string {
  return `0199${n.toString(16).padStart(4, '0')}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
}

function review(n: number, cardId: string, over: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    review_id: uuid(n),
    card_id: cardId,
    rating: ((n % 4) + 1) as ReviewRecord['rating'],
    reviewed_at: T0 + n * 1000,
    tz_offset: 540 - 60 * (n % 12),
    duration_ms: 1000 + n,
    answer_mode: n % 3 === 0 ? 'typed' : 'flip',
    fsrs_params_version: n % 5,
    resulting_due_at: T0 + n * 86_400_000 + 0.5,
    hlc: `${(T0 + n).toString(16).padStart(12, '0')}-${(n % 7).toString(16).padStart(4, '0')}-dev-${n % 2}`,
    ...(n % 3 === 0 ? { typed_answer: `답 ${n}` } : {}),
    ...over,
  };
}

const logOf = (lists: Record<string, ReviewRecord[]>): ReviewLog => {
  const log = new ReviewLog();
  for (const [cardId, list] of Object.entries(lists)) log.set(cardId, list);
  return log;
};

/** `packed` hydrated as `deserializeCollectionState` does, over a copy as storage gives it back. */
const hydrate = (packed: PackedReviews) => {
  const base = serializeLocalSnapshot(createEmptyState());
  return deserializeCollectionState(
    { ...base, packedReviews: structuredClone(packed) },
    { owned: true },
  );
};

const sorted = (log: ReviewLog) => Object.fromEntries([...log].map(([id, l]) => [id, l]));

describe('packReviews', () => {
  const lists = {
    c2: [review(1, 'c2'), review(3, 'c2'), review(4, 'c2')],
    c1: [review(6, 'c1')],
    c3: [review(9, 'c3'), review(10, 'c3')],
  };

  it('gives every record back, typed answers included, with nothing kept as plain records', () => {
    const packed = packReviews(logOf(lists));
    expect(packed.raw).toEqual([]);
    expect(packed.cardIds).toEqual(['c1', 'c2', 'c3']);
    expect(packedReviewsIntact(packed)).toBe(true);
    expect(sorted(hydrate(packed).reviewsByCard)).toEqual(lists);
  });

  it.each<[string, Partial<ReviewRecord>]>([
    ['an id that is no uuid', { review_id: 'anki-17' }],
    ['an uppercase uuid', { review_id: uuid(1).toUpperCase().replace('0199', '019A') }],
    ['a fractional duration', { duration_ms: 12.5 }],
    ['a negative duration', { duration_ms: -1 }],
    ['a duration past 32 bits', { duration_ms: 2 ** 32 }],
    ['a time zone past 16 bits', { tz_offset: 40_000 }],
    ['an HLC in another shape', { hlc: 'x' }],
    ['an HLC with an uppercase wall time', { hlc: '0199ABCDEF00-0000-dev-a' }],
    ['a record of another card', { card_id: 'other' }],
    ['a key this build does not know', { extra: 1 } as Partial<ReviewRecord>],
  ])('keeps the list with %s as it is, and packs the others', (_label, over) => {
    const odd = { ...lists, c2: [review(1, 'c2'), review(3, 'c2'), review(4, 'c2', over)] };
    const packed = packReviews(logOf(odd));
    expect(packed.raw).toEqual([[1, odd.c2]]);
    expect(packed.counts).toEqual([1, 0, 2]);
    expect(packedReviewsIntact(packed)).toBe(true);
    const state = hydrate(packed);
    expect(sorted(state.reviewsByCard)).toEqual(odd);
    // Reviews on both sides of the plain list are still found, and its own are too.
    for (const [cardId, list] of Object.entries(odd)) {
      for (const r of list) expect(state.reviewIdToCardId.get(r.review_id)).toBe(cardId);
    }
  });

  it('skips cards without a review', () => {
    const packed = packReviews(logOf({ c1: [], c2: lists.c2 }));
    expect(packed.cardIds).toEqual(['c2']);
    expect(packReviews(new ReviewLog()).cardIds).toEqual([]);
  });

  it('packs a hydrated log the same as the plain one, whatever was read or changed since', async () => {
    const cardIds = Array.from({ length: 12 }, (_, i) => `c${String(i).padStart(2, '0')}`);
    const change = fc.record({
      card: fc.nat({ max: 13 }),
      kind: fc.constantFrom('read', 'add', 'odd', 'delete'),
    });
    await fc.assert(
      fc.property(
        fc.array(fc.nat({ max: 4 }), { minLength: 12, maxLength: 12 }),
        fc.array(change, { maxLength: 8 }),
        (counts, changes) => {
          let n = 0;
          const plain = new ReviewLog();
          cardIds.forEach((id, i) => {
            const list = Array.from({ length: counts[i] ?? 0 }, () => review(n++, id));
            if (list.length > 0) plain.set(id, list);
          });
          const packed = hydrate(packReviews(plain)).reviewsByCard;
          for (const { card, kind } of changes) {
            const id = `c${String(card).padStart(2, '0')}`;
            const added = review(n++, id, kind === 'odd' ? { review_id: `rev-${n}` } : {});
            for (const log of [plain, packed]) {
              if (kind === 'delete') log.delete(id);
              else if (kind === 'read') log.get(id);
              else log.set(id, [...(log.get(id) ?? []), { ...added }]);
            }
          }
          const again = packReviews(packed);
          expect(packedReviewsIntact(again)).toBe(true);
          const back = hydrate(again).reviewsByCard;
          expect(sorted(back)).toEqual(sorted(hydrate(packReviews(plain)).reviewsByCard));
          expect(new Set(back.keys())).toEqual(
            new Set([...plain].filter(([, l]) => l.length > 0).map(([id]) => id)),
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('a log hydrated from packed reviews', () => {
  const lists = {
    c1: [review(6, 'c1'), review(8, 'c1')],
    c2: [review(1, 'c2')],
    c3: [review(12, 'c3')],
  };
  const open = () => {
    const rows = new PackedReviewRows(packReviews(logOf(lists)));
    return { log: new ReviewLog(rows), read: vi.spyOn(rows, 'read'), rows };
  };

  it('decodes only the cards something reads, once each', () => {
    const { log, read } = open();
    expect(log.size).toBe(3);
    expect(log.has('c2')).toBe(true);
    expect(read).not.toHaveBeenCalled();
    const list = log.get('c2');
    expect(list).toEqual(lists.c2);
    expect(log.get('c2')).toBe(list);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('answers the launch questions without decoding', () => {
    const { log, read } = open();
    expect(log.hasAtLeast(4)).toBe(true);
    expect(log.hasAtLeast(5)).toBe(false);
    expect(log.latestReviewMs()).toBe(T0 + 12_000);
    expect([...log.cardsReviewedSince(T0 + 8000)]).toEqual(['c1', 'c3']);
    expect(read).not.toHaveBeenCalled();
    // The same once the lists are live.
    log.get('c1')?.push(review(20, 'c1'));
    expect(log.hasAtLeast(5)).toBe(true);
    expect(log.latestReviewMs()).toBe(T0 + 20_000);
    expect([...log.cardsReviewedSince(T0 + 9000)]).toEqual(['c1', 'c3']);
  });

  it('copyOf hands out a list of its own and keeps the card packed', () => {
    const { log } = open();
    const copy = log.copyOf('c1');
    copy?.pop();
    expect(typeof log.held('c1')).toBe('number');
    expect(log.get('c1')).toEqual(lists.c1);
  });

  it('packs untouched cards without decoding them', () => {
    const { log, read } = open();
    log.get('c2');
    read.mockClear();
    packReviews(log);
    expect(read).not.toHaveBeenCalled();
  });

  it('finds the card of a packed review, and of one added later', () => {
    const index = new PackedReviewIndex(open().rows);
    for (const [cardId, list] of Object.entries(lists)) {
      for (const r of list) expect(index.get(r.review_id)).toBe(cardId);
    }
    expect(index.has(uuid(99))).toBe(false);
    expect(index.has('rev-1')).toBe(false);
    index.set('rev-1', 'c9');
    expect(index.get('rev-1')).toBe('c9');
  });

  it('serializes to the same plain JSON as the state it was packed from', () => {
    const state = createEmptyState();
    state.reviewsByCard = logOf(lists);
    const hydrated = deserializeCollectionState(serializeLocalSnapshot(state));
    expect(JSON.stringify(serializeCollectionState(hydrated))).toBe(
      JSON.stringify(serializeCollectionState(state)),
    );
  });
});

describe('packedReviewsIntact', () => {
  const packed = () => packReviews(logOf({ c1: [review(1, 'c1'), review(2, 'c1')] }));

  it.each(REVIEW_COLUMN_NAMES)('is false when column %s is short or missing', (name) => {
    const short = packed();
    short.columns = { ...short.columns, [name]: short.columns[name].slice(1) };
    expect(packedReviewsIntact(short)).toBe(false);
    const missing = packed();
    missing.columns = { ...missing.columns, [name]: undefined };
    expect(packedReviewsIntact(missing)).toBe(false);
  });

  it.each(['cardIds', 'counts', 'modes', 'devices', 'typedRows', 'columns', 'raw'] as const)(
    'is false without %s',
    (part) => {
      expect(packedReviewsIntact({ ...packed(), [part]: undefined } as never)).toBe(false);
    },
  );

  // The first value past each dictionary: hydrating it would give reviews without a mode or device.
  it.each(['modes', 'devices'] as const)(
    'is false when a row points past the last of %s',
    (part) => {
      const whole = packed();
      expect(whole[part].length).toBeGreaterThan(0);
      expect(packedReviewsIntact({ ...whole, [part]: whole[part].slice(0, -1) })).toBe(false);
      expect(packedReviewsIntact({ ...whole, [part]: [] })).toBe(false);
    },
  );

  // Each list adds up to the two rows the columns hold.
  it.each([[[-1, 3]], [[0.5, 1.5]], [['', 2]], [[null, 2]]])(
    'is false when the row counts are %j',
    (counts) => {
      const two = packReviews(logOf({ c1: [review(1, 'c1')], c2: [review(2, 'c2')] }));
      expect(packedReviewsIntact(two)).toBe(true);
      expect(packedReviewsIntact({ ...two, counts } as never)).toBe(false);
    },
  );

  it.each([
    ['a card past the last one', [1, []]],
    ['a negative card', [-1, []]],
    ['a card that is not a number', ['0', []]],
    ['no list', [0]],
    ['a list that is not an array', [0, {}]],
    ['no entry', null],
  ])('is false when a plain list has %s', (_label, entry) => {
    expect(packedReviewsIntact({ ...packed(), raw: [entry] } as never)).toBe(false);
  });
});
