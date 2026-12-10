import { describe, expect, it } from 'vitest';
import * as flashCore from '../src/index.ts';
import { applyEvents, createEmptyState, createEventFactory } from '../src/events/replay.ts';
import { ReviewLog } from '../src/events/review-log.ts';
import { deserializeCollectionState, serializeCollectionState } from '../src/events/snapshot.ts';
import { createHlcState } from '../src/hlc.ts';
import { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } from '../src/samples/decks.ts';
import type { ReviewRecord } from '../src/model/types.ts';

function review(id: string, cardId: string): ReviewRecord {
  return {
    review_id: id,
    card_id: cardId,
    rating: 3,
    reviewed_at: 1,
    tz_offset: 0,
    duration_ms: 1000,
    answer_mode: 'flip',
    fsrs_params_version: 0,
    resulting_due_at: 2,
    hlc: '000000000001-0000-dev-a',
  };
}

describe('ReviewLog', () => {
  it('behaves like the Map it replaces', () => {
    const log = new ReviewLog();
    const map = new Map<string, ReviewRecord[]>();
    for (const target of [log, map]) {
      target.set('c2', [review('r2', 'c2')]);
      target.set('c1', [review('r1', 'c1')]);
      target.set('c3', []);
      target.delete('c3');
    }
    expect(log.size).toBe(map.size);
    expect(log.has('c1')).toBe(true);
    expect(log.has('c3')).toBe(false);
    expect(log.get('c1')).toBe(log.get('c1'));
    expect([...log.keys()]).toEqual([...map.keys()]);
    expect([...log.values()]).toEqual([...map.values()]);
    expect([...log.entries()]).toEqual([...map.entries()]);
    expect([...log]).toEqual([...map]);
  });

  it('get returns the live list, so a push then set keeps it', () => {
    const log = new ReviewLog();
    const list = log.get('c1') ?? [];
    list.push(review('r1', 'c1'));
    log.set('c1', list);
    log.get('c1')?.push(review('r2', 'c1'));
    expect(log.get('c1')?.map((r) => r.review_id)).toEqual(['r1', 'r2']);
  });

  it('copyOf and setCopy share no list or record with the caller', () => {
    const log = new ReviewLog();
    const input = [review('r1', 'c1')];
    const stored = log.setCopy('c1', input);
    expect(stored).toEqual(input);
    expect(stored).not.toBe(input);
    expect(stored[0]).not.toBe(input[0]);
    expect(log.get('c1')).toBe(stored);

    const out = log.copyOf('c1');
    expect(out).toEqual(stored);
    expect(out).not.toBe(stored);
    expect(out?.[0]).not.toBe(stored[0]);
    expect(log.copyOf('missing')).toBeUndefined();
  });

  it('is exported from @flash/core', () => {
    expect(flashCore.ReviewLog).toBe(ReviewLog);
  });
});

/**
 * agy's note on #280: `CollectionState` holds a `ReviewLog` class instance, which `structuredClone`
 * (and `postMessage`, IndexedDB) turns into a plain object without its methods. A state is copied
 * through a snapshot instead (`serializeCollectionState` / `deserializeCollectionState`).
 */
describe('copying a whole CollectionState', () => {
  const sample = () => {
    const f = createEventFactory('dev-a', 0, createHlcState('dev-a', SAMPLE_SEED_EPOCH_MS));
    return applyEvents(createEmptyState(), buildSampleDeckEvents(f, SAMPLE_SEED_EPOCH_MS));
  };

  it('structuredClone loses the ReviewLog methods (why states go through a snapshot)', () => {
    const cloned = structuredClone(sample());
    expect(cloned.reviewsByCard).not.toBeInstanceOf(ReviewLog);
    expect(typeof (cloned.reviewsByCard as Partial<ReviewLog>).get).toBe('undefined');
  });

  it('a snapshot round trip keeps a working ReviewLog', () => {
    const state = sample();
    const copy = deserializeCollectionState(serializeCollectionState(state));
    expect(copy.reviewsByCard).toBeInstanceOf(ReviewLog);
    expect([...copy.reviewsByCard]).toEqual([...state.reviewsByCard]);
  });
});
