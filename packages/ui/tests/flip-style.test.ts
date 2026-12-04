// Settings › "When you flip a card": "Add below" stacks each reveal step under what is shown;
// "Turn the card" shows each step on its own side, and the last flip shows everything.
import type { Layout, Note } from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storeFlipStyle } from '../src/study/FlipStyleSetting.tsx';
import {
  faceSteps,
  FLIP_STYLE_KEY,
  isTurnedSide,
  populatedRevealStepsFor,
  readFlipStyle,
} from '../src/study/revealSteps.ts';
import { studyAnnouncementText } from '../src/study/StudyAnnouncer.tsx';
import { nextRevealStep, revealHint } from '../src/study/studyGestures.ts';

afterEach(() => vi.unstubAllGlobals());

interface Face {
  front: boolean;
  steps: string[][];
}

/** The faces a learner sees tapping through a card `taps` times from the front. */
function facesFor(steps: string[][], turn: boolean, taps: number, capturesFront = false): Face[] {
  const faces: Face[] = [];
  let step = 0;
  for (let i = 0; i <= taps; i += 1) {
    const turned = isTurnedSide(turn, step, steps.length);
    faces.push({ front: !turned, steps: faceSteps(steps, step, turned) });
    step = nextRevealStep(step, steps.length, capturesFront);
  }
  return faces;
}

const FRONT: Face = { front: true, steps: [] };

describe('flip style faces', () => {
  it('one step: both styles go front, everything, front', () => {
    const steps = [['meaning']];
    const expected = [FRONT, { front: true, steps }, FRONT];
    expect(facesFor(steps, false, 2)).toEqual(expected);
    expect(facesFor(steps, true, 2)).toEqual(expected);
  });

  it('two steps: Add below stacks, Turn shows side 2 alone, then everything, then round', () => {
    const steps = [['meaning'], ['example']];
    expect(facesFor(steps, false, 3)).toEqual([
      FRONT,
      { front: true, steps: [['meaning']] },
      { front: true, steps },
      FRONT,
    ]);
    expect(facesFor(steps, true, 5)).toEqual([
      FRONT,
      { front: false, steps: [['meaning']] },
      { front: true, steps },
      FRONT,
      { front: false, steps: [['meaning']] },
      { front: true, steps },
    ]);
  });

  it('three and four steps: each middle side replaces the last; the last flip shows everything', () => {
    const three = [['a'], ['b'], ['c']];
    expect(facesFor(three, true, 4)).toEqual([
      FRONT,
      { front: false, steps: [['a']] },
      { front: false, steps: [['b']] },
      { front: true, steps: three },
      FRONT,
    ]);
    expect(facesFor(three, false, 3).map((f) => f.steps.length)).toEqual([0, 1, 2, 3]);

    const four = [['a'], ['b'], ['c'], ['d']];
    expect(facesFor(four, true, 4)).toEqual([
      FRONT,
      { front: false, steps: [['a']] },
      { front: false, steps: [['b']] },
      { front: false, steps: [['c']] },
      { front: true, steps: four },
    ]);
  });

  it('skips empty steps, as populatedRevealStepsFor does', () => {
    const layout = {
      front_fields: ['word'],
      reveal_steps: [['meaning'], ['notes'], ['example']],
    } as unknown as Layout;
    const note = {
      fields: { word: '학교', meaning: 'school', notes: ' ', example: '학교에 가요' },
    };
    const steps = populatedRevealStepsFor(layout, note as unknown as Note);
    expect(steps).toEqual([['meaning'], ['example']]);
    expect(facesFor(steps, true, 3)).toEqual([
      FRONT,
      { front: false, steps: [['meaning']] },
      { front: true, steps },
      FRONT,
    ]);
  });

  it('a mode that captures its front wraps to the first side, never the bare front', () => {
    const steps = [['meaning'], ['example']];
    expect(facesFor(steps, true, 3, true).at(-1)).toEqual({ front: false, steps: [['meaning']] });
  });

  it('no steps: only the front', () => {
    expect(facesFor([], true, 2)).toEqual([FRONT, FRONT, FRONT]);
  });
});

describe('flip style wording', () => {
  it('announces sides in Turn mode, steps in Add below', () => {
    const at = (revealStep: number, turn: boolean, totalRevealSteps = 2) =>
      studyAnnouncementText({ caughtUp: false, revealStep, totalRevealSteps, turn });
    expect(at(1, true)).toBe('Side 2 of 3.');
    expect(at(2, true)).toBe('Side 3 of 3, everything shown.');
    expect(at(1, false)).toBe('Answer shown, step 1 of 2.');
    expect(at(1, true, 1)).toBe('Answer shown.');
    expect(at(0, true)).toBe('Next card.');
  });

  it('hints at the next side in Turn mode', () => {
    expect(revealHint(true, false, 2, false, true, true)).toBe('Tap for the next side •••');
    expect(revealHint(true, false, 2, false, true, false)).toBe('Tap for more •••');
    expect(revealHint(true, true, 2, false, true, true)).toBe('Tap to flip back');
  });
});

describe('flip style storage', () => {
  function stubStorage(): Map<string, string> {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v);
      },
      removeItem: (k: string) => {
        data.delete(k);
      },
    });
    return data;
  }

  it('defaults to Add below and keeps Turn the card on this device', () => {
    const data = stubStorage();
    expect(readFlipStyle()).toBe('below');
    storeFlipStyle('turn');
    expect(data.get(FLIP_STYLE_KEY)).toBe('turn');
    expect(readFlipStyle()).toBe('turn');
    storeFlipStyle('below');
    expect(data.has(FLIP_STYLE_KEY)).toBe(false);
    data.set(FLIP_STYLE_KEY, 'sideways');
    expect(readFlipStyle()).toBe('below');
  });

  it('falls back to Add below when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(readFlipStyle()).toBe('below');
    expect(() => storeFlipStyle('turn')).not.toThrow();
  });
});
