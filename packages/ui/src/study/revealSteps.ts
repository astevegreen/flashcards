import { type Layout, type Note, noteField } from '@flash/core';

/** Reveal steps with at least one non-empty field on the note (never zero steps). */
export function populatedRevealStepsFor(
  layout: Layout | undefined,
  note: Note | undefined,
): string[][] {
  if (!layout || !note) return [];
  const steps = layout.reveal_steps
    .map((stepKeys) => stepKeys.filter((key) => (noteField(note, key)?.trim().length ?? 0) > 0))
    .filter((stepKeys) => stepKeys.length > 0);
  return steps.length > 0 ? steps : [layout.reveal_steps[0] ?? []];
}

export const FLIP_STYLE_KEY = 'flash.flipStyle';

/**
 * Settings › "When you flip a card", kept on this device only: `below` adds each reveal step under
 * what is shown (the default); `turn` shows each step on its own side, then everything together.
 */
export function readFlipStyle(): 'below' | 'turn' {
  try {
    return globalThis.localStorage?.getItem(FLIP_STYLE_KEY) === 'turn' ? 'turn' : 'below';
  } catch {
    return 'below';
  }
}

/**
 * "Turn the card" between the front and the last flip: the face shows reveal step `revealStep`
 * alone, without the front. Its last flip shows everything, the same face "Add below" ends on.
 */
export function isTurnedSide(turn: boolean, revealStep: number, totalSteps: number): boolean {
  return turn && revealStep > 0 && revealStep < totalSteps;
}

/** The reveal steps on the face at `revealStep`: that step alone when turned, else every step so far. */
export function faceSteps<T>(steps: readonly T[], revealStep: number, turned: boolean): T[] {
  return steps.slice(turned ? revealStep - 1 : 0, Math.max(0, revealStep));
}
