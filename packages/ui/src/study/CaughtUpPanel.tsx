import { formatIntervalLabel, type CollectionState } from '@flash/core';
import { computeStudyActivity } from '@flash/core/stats';
import { useMemo } from 'react';
import { setStudyFilter, type ActiveStudyFilter } from './filterStore.ts';

export interface SessionSummary {
  reviewed: number;
  remembered: number;
  totalDurationMs: number;
}

function caughtUpMessage(
  nextLearningDueAt: number | undefined,
  nowMs: number,
  studyFilter: ActiveStudyFilter | undefined,
  buriedCount: number,
  reviewed: number,
): string {
  if (nextLearningDueAt !== undefined) {
    return `Next learning card is due in ${formatIntervalLabel(nextLearningDueAt, nowMs)}. It will appear automatically.`;
  }
  if (studyFilter) return `No cards in "${studyFilter.label}" are due right now.`;
  if (buriedCount > 0) {
    // Counts notes: a note studied today keeps its other cards back until the next study day.
    const notes = buriedCount === 1 ? '1 note has' : `${buriedCount} notes have`;
    const waiting = `${notes} another card waiting for tomorrow, so today's answers don't give it away.`;
    return reviewed > 0 ? `Nice work. ${waiting}` : waiting;
  }
  if (reviewed > 0) {
    return 'Nice work — every scheduled card in this selection is done for now.';
  }
  return 'You have finished all scheduled cards in this selection.';
}

function formatDuration(totalMs: number): string {
  const totalSeconds = Math.max(1, Math.round(totalMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

const WEEKDAY_INITIAL = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

function heatLevelClass(count: number, maxCount: number): string {
  if (count <= 0) return 'bg-[var(--surface-2)] text-[var(--muted)]';
  const ratio = maxCount > 0 ? count / maxCount : 1;
  if (ratio >= 0.75) return 'bg-emerald-500 text-emerald-950';
  if (ratio >= 0.4) return 'bg-emerald-500/60 text-emerald-950 dark:text-emerald-50';
  return 'bg-emerald-500/25 text-emerald-900 dark:text-emerald-200';
}

const PANEL_ACCENT_BUTTON_CLASS =
  'rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.98]';

export interface CaughtUpPanelProps {
  nextLearningDueAt: number | undefined;
  nowMs: number;
  tzOffsetMinutes?: number;
  state?: CollectionState;
  stateVersion?: number;
  sessionSummary?: SessionSummary;
  studyFilter: ActiveStudyFilter | undefined;
  buriedCount: number;
  canStudyAll: boolean;
  onStudyAll: () => void;
  /** Opens custom study (extra new cards today, review ahead, practice). */
  onStudyMore: () => void;
  onOpenLibrary: () => void;
}

/**
 * Nothing to study right now: why, session summary when cards were reviewed, and where to go next.
 * Lazily loaded from the Study screen, so it costs the initial study bundle nothing (§8).
 */
export function CaughtUpPanel({
  nextLearningDueAt,
  nowMs,
  tzOffsetMinutes = 0,
  state,
  stateVersion = 0,
  sessionSummary,
  studyFilter,
  buriedCount,
  canStudyAll,
  onStudyAll,
  onStudyMore,
  onOpenLibrary,
}: Readonly<CaughtUpPanelProps>) {
  const hasFilter = Boolean(studyFilter);
  const reviewed = sessionSummary?.reviewed ?? 0;
  const retentionPct =
    reviewed > 0 && sessionSummary
      ? Math.round((sessionSummary.remembered / reviewed) * 100)
      : null;

  const activity = useMemo(() => {
    if (!state || reviewed <= 0) return null;
    return computeStudyActivity(state, { nowMs, tzOffsetMinutes, heatmapDays: 7 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, stateVersion, nowMs, tzOffsetMinutes, reviewed]);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center sm:p-8">
      <div className="flex flex-col items-center gap-1.5">
        <h2 className="text-xl font-bold">
          {nextLearningDueAt !== undefined ? 'Learning card coming up' : 'All caught up for today!'}
        </h2>
        <p className="max-w-sm text-sm text-[var(--muted)]">
          {caughtUpMessage(nextLearningDueAt, nowMs, studyFilter, buriedCount, reviewed)}
        </p>
      </div>

      {reviewed > 0 && sessionSummary && (
        <div data-testid="session-summary" className="flex w-full max-w-md flex-col gap-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
              <div
                data-testid="session-reviewed-count"
                className="text-lg font-bold tabular-nums text-[var(--fg)]"
              >
                {reviewed}
              </div>
              <div className="text-[11px] font-medium text-[var(--muted)]">
                {reviewed === 1 ? 'Review' : 'Reviews'}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
              <div
                data-testid="session-retention-pct"
                className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400"
              >
                {retentionPct}%
              </div>
              <div className="text-[11px] font-medium text-[var(--muted)]">Remembered</div>
            </div>
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
              <div
                data-testid="session-time-spent"
                className="text-lg font-bold tabular-nums text-[var(--fg)]"
              >
                {formatDuration(sessionSummary.totalDurationMs)}
              </div>
              <div className="text-[11px] font-medium text-[var(--muted)]">Time spent</div>
            </div>
          </div>

          {activity && (
            <div
              data-testid="session-heatmap-7d"
              className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--fg)]">
                  {activity.currentStreak > 0
                    ? `${activity.currentStreak}-day streak`
                    : 'Session complete'}
                </span>
                <span className="font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                  +{reviewed} this session
                </span>
              </div>
              <ol className="grid grid-cols-7 gap-1.5" aria-label="Last 7 study days">
                {activity.days.map((day, idx) => {
                  const isToday = idx === activity.days.length - 1;
                  const label = `${day.date}: ${day.count} ${day.count === 1 ? 'review' : 'reviews'}`;
                  return (
                    <li
                      key={day.date}
                      title={label}
                      aria-current={isToday ? 'date' : undefined}
                      className={`relative flex flex-col items-center justify-center rounded-lg py-1 text-[11px] font-semibold tabular-nums ${heatLevelClass(
                        day.count,
                        activity.maxCount,
                      )} ${isToday ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg)]' : ''}`}
                    >
                      <span aria-hidden="true">{WEEKDAY_INITIAL[day.weekday]}</span>
                      <span className="sr-only">{label}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>
      )}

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
          data-testid="session-done-btn"
          onClick={onOpenLibrary}
          className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium transition-[transform,background-color] duration-150 hover:bg-[var(--surface-2)] active:scale-[0.98]"
        >
          {reviewed > 0 ? 'Done' : 'Open Decks'}
        </button>
      </div>
    </div>
  );
}
