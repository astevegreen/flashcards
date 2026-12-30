import type { StudyMethod } from '@flash/core';
import { Suspense, use, useEffect, useId, useState } from 'react';
import { PopoverMenuContext } from '../layout/popoverMenuContext.ts';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { retryImport } from '../lazy/retryImport.ts';
import { useApp } from '../state/AppContext.tsx';
import type { ActiveStudyFilter } from './filterStore.ts';
import type { StudyOptionsContext } from './studyOptionsActions.ts';
import {
  getInstalledPractice,
  METHOD_LABELS,
  openSessionStudyOptions,
  ORDER_LABELS,
  setInstalledPractice,
  setSessionStudyMethod,
  useSessionStudyOptions,
} from './studyOptionsStore.ts';

// The popover body and the practice session code load on first use (§8).
const LazyStudyOptionsPanel = lazyWithRetry(() =>
  import('./StudyOptionsPanel.tsx').then((m) => ({ default: m.StudyOptionsPanel })),
);

export interface StudyOptionsBarProps {
  /** The Study deck selection (`activeDeckId`). */
  deckId: string | undefined;
  /** The filter / custom study session running now (in scope). */
  studyFilter: ActiveStudyFilter | undefined;
}

/**
 * "Method · Order" row of the Study screen's ⋯ menu (session only); it opens in place. Spaced
 * repetition runs today's FSRS queue in the chosen order (`buildStudyQueue` `order`); Practice runs
 * a cram session over the current deck and filter (`PracticeRecorded`, never FSRS). Choices reset
 * when the deck selection changes or the app restarts; Settings › Study Preferences holds the
 * defaults (the default method applies until the user picks one this session). Only the row is on
 * the critical path (§8). Keep it mounted while the menu is closed: its effects apply the default
 * method and end practice.
 */
export function StudyOptionsBar({ deckId, studyFilter }: Readonly<StudyOptionsBarProps>) {
  const { state, getEventFactory, emitEvents } = useApp();
  const options = useSessionStudyOptions(deckId);
  const panelId = useId();
  const menu = use(PopoverMenuContext);
  // Open only for this visit to the menu: the next ⋯ starts with the row closed.
  const [openVisit, setOpenVisit] = useState<number>();
  const open = openVisit === menu.visit;

  const session = studyFilter?.session;
  const practice = session?.kind === 'practice' ? session : undefined;
  const scheduleOrder = options?.order ?? state.preferences.study_order ?? 'deck';
  const method: StudyMethod = practice ? 'practice' : 'schedule';
  const order = practice ? practice.order : scheduleOrder;
  const ctx: StudyOptionsContext = {
    deps: { state, getEventFactory, emitEvents },
    deckId,
    studyFilter,
    scheduleOrder,
  };

  // A practice session this chip started was ended elsewhere (its × chip, "Clear filter"):
  // that is a choice of the schedule for this session.
  useEffect(() => {
    const installed = getInstalledPractice();
    if (installed === undefined || installed.active === studyFilter) return;
    setInstalledPractice(undefined);
    if (installed.deckId === deckId) setSessionStudyMethod(deckId, 'schedule');
  }, [studyFilter, deckId]);

  // Settings "Default study method", whenever the deck selection or the default changes.
  const defaultMethod = state.preferences.study_method ?? 'schedule';
  useEffect(() => {
    openSessionStudyOptions(deckId);
    const installed = getInstalledPractice();
    const needed =
      defaultMethod === 'practice'
        ? !studyFilter
        : studyFilter !== undefined && installed?.active === studyFilter;
    if (!needed || options?.method !== undefined) return;
    retryImport(() => import('./studyOptionsActions.ts'))
      .then((m) => m.applyDefaultMethod(ctx, defaultMethod))
      .catch(() => {
        // A failed chunk load leaves the current session running.
      });
    // Only when the deck selection or the saved default changes (session semantics).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckId, defaultMethod]);

  if (session?.kind === 'ahead') return null;

  const orderLabel = order === undefined ? '' : ORDER_LABELS[order];
  const sessionSummary = orderLabel
    ? `${METHOD_LABELS[method]}, ${orderLabel}`
    : METHOD_LABELS[method];
  return (
    <div className="border-y border-[var(--border)] py-1">
      <p aria-hidden="true" className="px-3 pt-1 text-xs text-[var(--muted)]">
        Study method
      </p>
      <button
        type="button"
        data-testid="study-options-btn"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Study method and order: ${sessionSummary}`}
        onClick={() => setOpenVisit(open ? undefined : menu.visit)}
        title={`This session: ${sessionSummary}`}
        className="w-full rounded-lg px-3 py-2 text-left font-medium hover:bg-[var(--surface-2)]"
      >
        {method === 'practice' ? 'Practice' : 'SRS'}
        {orderLabel ? ` · ${orderLabel}` : ''}
      </button>
      <div
        id={panelId}
        hidden={!open}
        role="group"
        aria-label="Study options for this session"
        data-testid="study-options-panel"
        className="px-3 py-2 text-xs"
      >
        {open && (
          <Suspense fallback={<div className="py-2 text-[var(--muted)]">Loading…</div>}>
            <LazyStudyOptionsPanel ctx={ctx} method={method} order={order} onDone={menu.close} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
