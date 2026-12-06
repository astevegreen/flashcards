import { formatIntervalLabel } from '@flash/core';
import { setStudyFilter, type ActiveStudyFilter } from './filterStore.ts';

function caughtUpMessage(
  nextLearningDueAt: number | undefined,
  nowMs: number,
  studyFilter: ActiveStudyFilter | undefined,
  buriedCount: number,
): string {
  if (nextLearningDueAt !== undefined) {
    return `Next learning card is due in ${formatIntervalLabel(nextLearningDueAt, nowMs)}. It will appear automatically.`;
  }
  if (studyFilter) return `No cards in "${studyFilter.label}" are due right now.`;
  if (buriedCount > 0) {
    return `${buriedCount} sibling card(s) are buried until tomorrow's study day.`;
  }
  return 'You have finished all scheduled cards in this selection.';
}

const PANEL_ACCENT_BUTTON_CLASS =
  'rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white';

export interface CaughtUpPanelProps {
  nextLearningDueAt: number | undefined;
  nowMs: number;
  studyFilter: ActiveStudyFilter | undefined;
  buriedCount: number;
  canStudyAll: boolean;
  onStudyAll: () => void;
  /** Opens custom study (extra new cards today, review ahead, practice). */
  onStudyMore: () => void;
  onOpenLibrary: () => void;
}

/**
 * Nothing to study right now: why, and where to go next. Lazily loaded from the Study screen, so
 * it costs the initial study bundle nothing (§8).
 */
export function CaughtUpPanel({
  nextLearningDueAt,
  nowMs,
  studyFilter,
  buriedCount,
  canStudyAll,
  onStudyAll,
  onStudyMore,
  onOpenLibrary,
}: Readonly<CaughtUpPanelProps>) {
  const hasFilter = Boolean(studyFilter);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
      <h2 className="text-xl font-bold">
        {nextLearningDueAt !== undefined ? 'Learning card coming up' : 'All caught up for today!'}
      </h2>
      <p className="max-w-sm text-sm text-[var(--muted)]">
        {caughtUpMessage(nextLearningDueAt, nowMs, studyFilter, buriedCount)}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {hasFilter && (
          <button
            type="button"
            data-testid="study-filter-clear-empty"
            onClick={() => setStudyFilter(undefined)}
            className={PANEL_ACCENT_BUTTON_CLASS}
          >
            Clear filter
          </button>
        )}
        {canStudyAll && !hasFilter && (
          <button type="button" onClick={onStudyAll} className={PANEL_ACCENT_BUTTON_CLASS}>
            Study All Decks
          </button>
        )}
        {!hasFilter && (
          <button
            type="button"
            data-testid="study-more-btn"
            onClick={onStudyMore}
            className={PANEL_ACCENT_BUTTON_CLASS}
          >
            Study more
          </button>
        )}
        <button
          type="button"
          onClick={onOpenLibrary}
          className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-2)]"
        >
          Open Decks
        </button>
      </div>
    </div>
  );
}
