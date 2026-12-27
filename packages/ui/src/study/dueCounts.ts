import type { StudyCounts } from '@flash/core';

export type ShownCounts = Pick<StudyCounts, 'new' | 'learning' | 'due' | 'learningLater'>;

/**
 * The learning count in words. Cards just answered come back later today, so they are named beside
 * the ones due now: "0 learning" alone reads as if they were lost.
 */
export function learningCountText(counts: Pick<StudyCounts, 'learning' | 'learningLater'>): string {
  return counts.learningLater
    ? `${counts.learning} learning now, ${counts.learningLater} later today`
    : `${counts.learning} learning`;
}

/** The due-count chips as one labelled sentence; the chips themselves are hidden from readers. */
export function dueCountsText(counts: ShownCounts): string {
  return `${counts.new} new, ${learningCountText(counts)}, ${counts.due} due for review`;
}
