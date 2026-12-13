import {
  applyEvents,
  buildExampleCourseEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  evaluateCourseProgress,
  EXAMPLE_COURSE_ID,
  EXAMPLE_PAGE_1_ID,
} from '@flash/core';
import { describe, expect, it } from 'vitest';

describe('buildExampleCourseEvents', () => {
  const t0 = Date.UTC(2026, 11, 13, 12, 0, 0);

  it('builds an example course and lesson pages with zero decks when no deck exists', () => {
    const fb = createEventFactory('dev-1', 0, createHlcState('dev-1', t0));
    const events = buildExampleCourseEvents(fb, t0);
    const state = applyEvents(createEmptyState(), events);

    expect(state.decks.size).toBe(0);
    expect(state.pages.size).toBe(2);
    const course = state.courses.get(EXAMPLE_COURSE_ID);
    expect(course).toBeDefined();
    if (!course) return;

    const progress = evaluateCourseProgress(state, course, { nowMs: t0, tzOffsetMinutes: 0 });
    expect(progress.items).toHaveLength(2);
    expect(progress.items[0]?.unlocked).toBe(true);
    expect(progress.items[1]?.unlocked).toBe(false);

    const readState = applyEvents(state, [
      fb.create('PageRead', { page_id: EXAMPLE_PAGE_1_ID, read_at: t0 + 10 }, t0 + 10),
    ]);
    const readCourse = readState.courses.get(EXAMPLE_COURSE_ID);
    if (!readCourse) throw new Error('missing course after PageRead');
    const unlocked = evaluateCourseProgress(readState, readCourse, {
      nowMs: t0 + 10,
      tzOffsetMinutes: 0,
    });
    expect(unlocked.items[1]?.unlocked).toBe(true);
  });

  it('links an existing deck as step 2 when provided', () => {
    const fb = createEventFactory('dev-1', 0, createHlcState('dev-1', t0));
    const events = buildExampleCourseEvents(fb, t0, 'deck-existing');
    const state = applyEvents(createEmptyState(), events);

    expect(state.pages.size).toBe(1);
    const course = state.courses.get(EXAMPLE_COURSE_ID);
    expect(course?.items).toEqual([
      { kind: 'page', ref_id: EXAMPLE_PAGE_1_ID },
      { kind: 'deck', ref_id: 'deck-existing', unlocks_after_page_id: EXAMPLE_PAGE_1_ID },
    ]);
  });
});
