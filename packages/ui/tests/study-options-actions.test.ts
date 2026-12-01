import type { CardFilter, PracticeOrder } from '@flash/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveStudyFilter, StudySession } from '../src/study/filterStore.ts';
import type { SessionDeps } from '../src/study/studySessions.ts';

const { setStudyFilter, createPracticeSession } = vi.hoisted(() => ({
  setStudyFilter: vi.fn(),
  createPracticeSession: vi.fn(),
}));

vi.mock('../src/study/filterStore.ts', () => ({ setStudyFilter }));
vi.mock('../src/study/studySessions.ts', () => ({ createPracticeSession }));

const { applyDefaultMethod, chooseMethod, chooseOrder, endPractice, startPractice } =
  await import('../src/study/studyOptionsActions.ts');
const {
  getInstalledPractice,
  getSessionStudyOptions,
  setInstalledPractice,
  setSessionStudyMethod,
} = await import('../src/study/studyOptionsStore.ts');

/** A practice session whose `withOrder` returns the same session in another order. */
function fakePractice(order?: PracticeOrder, reorderable = true): StudySession {
  const session: StudySession = {
    kind: 'practice',
    buildQueue: vi.fn(),
    ...(order === undefined ? {} : { order }),
  };
  if (reorderable) session.withOrder = (next) => fakePractice(next);
  return session;
}

const deps = {} as SessionDeps;
let deckSeq = 0;
/** A fresh deck id per test: the session options store is module state. */
let deckId: string;

beforeEach(() => {
  setStudyFilter.mockReset();
  createPracticeSession.mockReset();
  createPracticeSession.mockImplementation((_d: SessionDeps, _f: CardFilter, o: PracticeOrder) =>
    fakePractice(o),
  );
  setInstalledPractice(undefined);
  deckSeq += 1;
  deckId = `deck-${deckSeq}`;
});

const ctx = (studyFilter?: ActiveStudyFilter, scheduleOrder: PracticeOrder = 'deck') => ({
  deps,
  deckId,
  studyFilter,
  scheduleOrder,
});

/** The filter most recently handed to the filter store. */
const lastFilter = (): ActiveStudyFilter | undefined => setStudyFilter.mock.lastCall?.[0];

describe('startPractice', () => {
  it('practises the selected deck when no filter runs', () => {
    startPractice(ctx(), 'random', false);
    expect(createPracticeSession).toHaveBeenCalledWith(deps, {}, 'random');
    const next = lastFilter();
    expect(next).toMatchObject({ label: 'Practice', filter: {}, scope: { deckId } });
    expect(next?.session?.order).toBe('random');
    expect(getInstalledPractice()).toEqual({ active: next, deckId, auto: false });
  });

  it('practises over a running schedule-mode filter, keeping its scope', () => {
    const base: ActiveStudyFilter = {
      label: 'Verbs',
      filter: { deckIds: ['d1'] },
      scope: { deckId: 'other' },
    };
    startPractice(ctx(base), 'deck', true);
    expect(createPracticeSession).toHaveBeenCalledWith(deps, base.filter, 'deck');
    expect(lastFilter()).toMatchObject({
      label: 'Verbs · Practice',
      filter: base.filter,
      scope: { deckId: 'other' },
    });
    expect(getInstalledPractice()?.auto).toBe(true);
  });

  it('does not stack on a running custom study session', () => {
    const custom: ActiveStudyFilter = {
      label: 'Ahead',
      filter: { deckIds: ['d1'] },
      session: { kind: 'ahead', buildQueue: vi.fn() },
    };
    startPractice(ctx(custom), 'deck', false);
    expect(createPracticeSession).toHaveBeenCalledWith(deps, {}, 'deck');
    expect(lastFilter()?.label).toBe('Practice');
  });
});

describe('endPractice', () => {
  it('returns to the schedule-mode filter it replaced', () => {
    const base: ActiveStudyFilter = { label: 'Verbs', filter: { deckIds: ['d1'] } };
    startPractice(ctx(base), 'deck', false);
    const practice = must(lastFilter());
    endPractice(practice);
    expect(lastFilter()).toBe(base);
    expect(getInstalledPractice()).toBeUndefined();
  });

  it('returns to the plain queue when practice started without a filter', () => {
    startPractice(ctx(), 'deck', false);
    endPractice(must(lastFilter()));
    expect(setStudyFilter).toHaveBeenLastCalledWith(undefined);
  });

  it('keeps a Custom study practice filter on the normal schedule', () => {
    const fromCustom: ActiveStudyFilter = {
      label: 'Hanja · practice',
      filter: { deckIds: ['d1'] },
      scope: { deckId },
      session: fakePractice(),
    };
    endPractice(fromCustom);
    expect(lastFilter()).toEqual({ label: 'Filter', filter: fromCustom.filter, scope: { deckId } });

    const unscoped: ActiveStudyFilter = { ...fromCustom };
    delete unscoped.scope;
    endPractice(unscoped);
    expect(lastFilter()).toEqual({ label: 'Filter', filter: fromCustom.filter });
  });

  it('drops a Custom study practice with an empty filter', () => {
    endPractice({ label: 'All · practice', filter: {}, session: fakePractice() });
    expect(setStudyFilter).toHaveBeenLastCalledWith(undefined);
  });
});

describe('applyDefaultMethod', () => {
  it('starts an automatic practice session for the Practice default', () => {
    applyDefaultMethod(ctx(undefined, 'random'), 'practice');
    expect(createPracticeSession).toHaveBeenCalledWith(deps, {}, 'random');
    expect(getInstalledPractice()?.auto).toBe(true);
  });

  it('never overrides a method the user chose this session', () => {
    setSessionStudyMethod(deckId, 'schedule');
    applyDefaultMethod(ctx(), 'practice');
    expect(setStudyFilter).not.toHaveBeenCalled();
  });

  it('never replaces a filter the user started, nor restarts its own practice', () => {
    applyDefaultMethod(ctx({ label: 'Verbs', filter: { deckIds: ['d1'] } }), 'practice');
    expect(setStudyFilter).not.toHaveBeenCalled();

    applyDefaultMethod(ctx(), 'practice');
    expect(setStudyFilter).toHaveBeenCalledTimes(1);
    // The practice session is already installed for this deck (filter cleared elsewhere).
    applyDefaultMethod(ctx(), 'practice');
    expect(setStudyFilter).toHaveBeenCalledTimes(1);
  });

  it('ends only an automatic practice session for the Spaced repetition default', () => {
    applyDefaultMethod(ctx(), 'practice');
    const auto = must(lastFilter());
    applyDefaultMethod(ctx(auto), 'schedule');
    expect(setStudyFilter).toHaveBeenLastCalledWith(undefined);
    expect(getInstalledPractice()).toBeUndefined();

    setStudyFilter.mockClear();
    startPractice(ctx(), 'deck', false);
    const manual = must(lastFilter());
    applyDefaultMethod(ctx(manual), 'schedule');
    expect(setStudyFilter).toHaveBeenCalledTimes(1);
    expect(getInstalledPractice()?.active).toBe(manual);
  });

  it('leaves a practice session it did not install alone', () => {
    const elsewhere: ActiveStudyFilter = { label: 'P', filter: {}, session: fakePractice() };
    applyDefaultMethod(ctx(elsewhere), 'schedule');
    expect(setStudyFilter).not.toHaveBeenCalled();
  });
});

describe('chooseMethod', () => {
  it('does nothing when the chip already shows that method', () => {
    chooseMethod(ctx(), 'schedule');
    chooseMethod(ctx({ label: 'P', filter: {}, session: fakePractice() }), 'practice');
    expect(setStudyFilter).not.toHaveBeenCalled();
    expect(getSessionStudyOptions(deckId)).toBeUndefined();
  });

  it('starts a manual practice session and records the choice', () => {
    chooseMethod(ctx(undefined, 'random'), 'practice');
    expect(getSessionStudyOptions(deckId)).toEqual({ deckId, method: 'practice' });
    expect(getInstalledPractice()?.auto).toBe(false);
    expect(lastFilter()?.session?.order).toBe('random');
  });

  it('carries the practice order back to the scheduled queue', () => {
    startPractice(ctx(), 'random', false);
    chooseMethod(ctx(must(lastFilter())), 'schedule');
    expect(getSessionStudyOptions(deckId)).toEqual({ deckId, method: 'schedule', order: 'random' });
    expect(setStudyFilter).toHaveBeenLastCalledWith(undefined);
  });

  it('does not carry "hardest first", which the scheduled queue has no use for', () => {
    startPractice(ctx(), 'hardest', false);
    chooseMethod(ctx(must(lastFilter())), 'schedule');
    expect(getSessionStudyOptions(deckId)).toEqual({ deckId, method: 'schedule' });
  });
});

describe('chooseOrder', () => {
  it('reorders the running practice session and keeps its base and install', () => {
    const base: ActiveStudyFilter = { label: 'Verbs', filter: { deckIds: ['d1'] } };
    startPractice(ctx(base), 'deck', false);
    const practice = must(lastFilter());
    chooseOrder(ctx(practice), 'hardest');
    const updated = must(lastFilter());
    expect(updated).not.toBe(practice);
    expect(updated.session?.order).toBe('hardest');
    expect(updated.label).toBe(practice.label);
    expect(getInstalledPractice()?.active).toBe(updated);
    // The scheduled-queue order is untouched while practising.
    expect(getSessionStudyOptions(deckId)).toBeUndefined();
    // Ending the reordered session still returns to the filter the first one replaced.
    endPractice(updated);
    expect(lastFilter()).toBe(base);
  });

  it('reorders a practice session it did not install without claiming it', () => {
    const elsewhere: ActiveStudyFilter = { label: 'P', filter: {}, session: fakePractice('deck') };
    chooseOrder(ctx(elsewhere), 'random');
    expect(lastFilter()?.session?.order).toBe('random');
    expect(getInstalledPractice()).toBeUndefined();
  });

  it('ignores a practice session that cannot be reordered', () => {
    const fixed: ActiveStudyFilter = {
      label: 'P',
      filter: {},
      session: fakePractice('deck', false),
    };
    chooseOrder(ctx(fixed), 'random');
    expect(setStudyFilter).not.toHaveBeenCalled();
  });

  it('sets the scheduled-queue order when no practice runs, except "hardest first"', () => {
    chooseOrder(ctx(), 'random');
    expect(getSessionStudyOptions(deckId)).toEqual({ deckId, order: 'random' });
    chooseOrder(ctx(), 'hardest');
    expect(getSessionStudyOptions(deckId)).toEqual({ deckId, order: 'random' });
    expect(setStudyFilter).not.toHaveBeenCalled();
  });
});

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}
