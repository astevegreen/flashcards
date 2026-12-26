import { normalizeCardFilter } from '@flash/core';
import { useMemo } from 'react';
import { BACK_DISMISS_PROPS, useBackDismiss } from '../layout/useBackDismiss.ts';
import { useApp } from '../state/AppContext.tsx';
import { CustomStudySection } from './CustomStudySection.tsx';
import type { ActiveStudyFilter } from './filterStore.ts';

export interface StudyMorePanelProps {
  /** Decks in scope (`[]` = every deck). */
  deckIds: readonly string[];
  deckName: string;
  onStart: (active: ActiveStudyFilter) => void;
  onShowFilters: () => void;
  onClose: () => void;
}

/**
 * What "Study more" opens once the queue is empty: only the custom study choices. In the full
 * Filter panel they sit below every tag, which a big collection pushes screens down the page.
 * Tags picked in Library are not applied here, because this panel has nowhere to show them.
 */
export function StudyMorePanel({
  deckIds,
  deckName,
  onStart,
  onShowFilters,
  onClose,
}: Readonly<StudyMorePanelProps>) {
  const backRef = useBackDismiss<HTMLDivElement>(onClose);
  const { state, stateVersion, getEventFactory, emitEvents } = useApp();
  const filter = useMemo(() => normalizeCardFilter({ deckIds }), [deckIds]);

  return (
    <div
      ref={backRef}
      {...BACK_DISMISS_PROPS}
      aria-label="Study more"
      data-testid="study-more-panel"
      className="flex shrink-0 flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold">Study more</h2>
          <p className="text-xs text-[var(--muted)]">
            Scope: <span data-testid="study-more-scope">{deckName}</span>
          </p>
        </div>
        <button
          type="button"
          data-testid="study-more-close"
          onClick={onClose}
          className="rounded-lg border border-[var(--border)] px-2 py-0.5 text-xs font-medium hover:bg-[var(--surface-2)]"
        >
          Close
        </button>
      </div>

      <CustomStudySection
        state={state}
        stateVersion={stateVersion}
        deps={{ state, getEventFactory, emitEvents }}
        deckIds={deckIds}
        filter={filter}
        onStart={onStart}
        onDone={onClose}
      />

      <button
        type="button"
        data-testid="study-more-filters"
        onClick={onShowFilters}
        className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--surface-2)]"
      >
        Choose by tag or card type
      </button>
    </div>
  );
}
