import {
  applyFilterPreset,
  BUILTIN_FILTER_PRESETS,
  buildStudyQueue,
  filterCards,
  listCategories,
  normalizeCardFilter,
  uuidv7,
  type CardFilter,
  type CardStateKind,
  type CategoryCriterion,
  type StudySet,
} from '@flash/core';
import { useMemo, useState } from 'react';
import { useApp } from '../state/AppContext.tsx';
import { CategoryPicker } from './CategoryPicker.tsx';
import { CustomStudySection } from './CustomStudySection.tsx';
import { useBrowseFilter, type ActiveStudyFilter } from './filterStore.ts';
import { createPracticeSession } from './studySessions.ts';
import { SaveStudySetForm, saveStudySet, StudySetsSection } from './StudySetsSection.tsx';
import { studySetDefaultName } from './studySetName.ts';
import { StudyMorePanel } from './StudyMorePanel.tsx';
import { BACK_DISMISS_PROPS, useBackDismiss } from '../layout/useBackDismiss.ts';
import { useNow } from '../state/useNow.ts';

const SMALL_BTN =
  'rounded-lg border border-[var(--border)] px-2 py-0.5 text-xs font-medium hover:bg-[var(--surface-2)]';
const CHIP = 'rounded-full border px-2.5 py-1 text-xs';
const CHIP_ON = 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]';
const CHIP_OFF = 'border-[var(--border)] text-[var(--fg)] hover:bg-[var(--surface-2)]';
const SECTION_HEADING = 'text-xs font-semibold text-[var(--muted)]';

/** The card-state chips; a state chosen in Browse but not listed here gets its own chip too. */
const STATE_CHIPS: readonly CardStateKind[] = ['new', 'learning', 'due', 'leech'];
// `suspended` only arrives carried over from Browse, which calls it "Hidden from study".
const stateName = (kind: CardStateKind) =>
  kind === 'suspended' ? 'Hidden from study' : kind[0]?.toUpperCase() + kind.slice(1);

export interface StudyFilterPanelProps {
  /** Deck chosen in the Study header (`undefined` = all decks). */
  deckId: string | undefined;
  /** Set when "Study more" opened it: shows only custom study, and this opens the full panel. */
  onShowFilters?: (() => void) | undefined;
  onStart: (active: ActiveStudyFilter) => void;
  onClose: () => void;
}

/** The panel under the Study header: the full Filter panel, or only custom study ("Study more"). */
export function StudyFilterPanel({
  deckId,
  onShowFilters,
  onStart,
  onClose,
}: Readonly<StudyFilterPanelProps>) {
  const { state } = useApp();
  const browseDeckIds = useBrowseFilter().deckIds;
  const deckIds = useMemo(
    () => (deckId !== undefined ? [deckId] : [...(browseDeckIds ?? [])]),
    [deckId, browseDeckIds],
  );
  const deckName =
    deckIds.length === 0
      ? 'All decks'
      : deckIds.map((id) => state.decks.get(id)?.name ?? 'Unknown deck').join(', ');
  const shared = { deckIds, deckName, onStart, onClose };
  return onShowFilters ? (
    <StudyMorePanel {...shared} onShowFilters={onShowFilters} />
  ) : (
    <FullFilterPanel {...shared} deckId={deckId} />
  );
}

interface FullFilterPanelProps extends Pick<
  StudyFilterPanelProps,
  'deckId' | 'onStart' | 'onClose'
> {
  /** Decks in scope (`[]` = every deck). */
  deckIds: readonly string[];
  deckName: string;
}

interface FilterOption {
  id: string;
  label: string;
  description: string;
  filter: CardFilter;
}

/**
 * The Study "Filter" panel (Phase 9), lazily loaded so the study critical path stays in budget (§8).
 * Scope = the Study deck selection (or Browse's decks). Tags and card states are chips shown at
 * once; choosing any offers one action row: Study the due matches on schedule (normal FSRS state,
 * daily limits, sibling burying), Practice every match without touching FSRS, or Save as a synced
 * Study Set. "More ways to study" holds the performance presets (layered on the chosen tags),
 * saved Study Sets and Custom study (review ahead, extra new cards today).
 */
function FullFilterPanel({
  deckId,
  deckIds,
  deckName,
  onStart,
  onClose,
}: Readonly<FullFilterPanelProps>) {
  const backRef = useBackDismiss<HTMLDivElement>(onClose);
  const { state, stateVersion, getEventFactory, emitEvents } = useApp();
  const [savingOptionId, setSavingOptionId] = useState<string | null>(null);
  const deps = { state, getEventFactory, emitEvents };
  const startPractice = (label: string, filter: CardFilter) =>
    onStart({ label: `${label} · practice`, filter, session: createPracticeSession(deps, filter) });
  const studySet = (set: StudySet) =>
    set.mode === 'practice'
      ? startPractice(set.name, set.filter)
      : onStart({ label: set.name, filter: set.filter });
  const browseFilter = useBrowseFilter();
  const [categories, setCategories] = useState<CategoryCriterion | undefined>(
    browseFilter.categories,
  );
  const [states, setStates] = useState<readonly CardStateKind[]>(browseFilter.states ?? []);
  const [stateChips] = useState(() => [...new Set([...STATE_CHIPS, ...states])]);
  const toggleState = (kind: CardStateKind) =>
    setStates((cur) => (cur.includes(kind) ? cur.filter((k) => k !== kind) : [...cur, kind]));

  const categoryOptions = useMemo(
    () => listCategories(state, { deckIds }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, deckIds],
  );
  const labelOf = useMemo(() => {
    const labels = new Map(categoryOptions.map((c) => [c.tag, c.label ?? c.tag]));
    return (tag: string) => labels.get(tag) ?? tag;
  }, [categoryOptions]);

  const baseFilter = useMemo(
    () => normalizeCardFilter({ deckIds, categories }),
    [deckIds, categories],
  );

  const chosen = categories !== undefined || states.length > 0;
  const chosenStateNames = useMemo(
    () => stateChips.filter((k) => states.includes(k)).map(stateName),
    [stateChips, states],
  );
  const chosenName = useMemo(
    () => studySetDefaultName({ deckNames: [], categories, labelOf, stateNames: chosenStateNames }),
    [categories, labelOf, chosenStateNames],
  );

  const options = useMemo<FilterOption[]>(() => {
    const list: FilterOption[] = [];
    if (chosen) {
      list.push({
        id: 'custom',
        label: chosenName,
        description: '',
        filter: normalizeCardFilter({ ...baseFilter, states }),
      });
    }
    for (const preset of BUILTIN_FILTER_PRESETS) {
      list.push({
        id: preset.id,
        label: preset.name,
        description: preset.description,
        filter: applyFilterPreset(baseFilter, preset.id),
      });
    }
    return list;
  }, [baseFilter, states, chosen, chosenName]);

  const { nowMs, tzOffsetMinutes } = useNow({ refreshOn: stateVersion });
  const counts = useMemo(() => {
    const out = new Map<string, { matching: number; dueNow: number }>();
    for (const opt of options) {
      const matching = filterCards(state, opt.filter, {
        nowMs,
        tzOffsetMinutes,
        excludeSuspended: true,
      }).length;
      const dueNow = buildStudyQueue(state, { nowMs, tzOffsetMinutes, filter: opt.filter }).counts
        .total;
      out.set(opt.id, { matching, dueNow });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, stateVersion, options, nowMs, tzOffsetMinutes]);

  const countOf = (id: string) => counts.get(id) ?? { matching: 0, dueNow: 0 };
  const saveToggle = (opt: FilterOption) => (
    <button
      type="button"
      data-testid={`study-filter-save-${opt.id}`}
      aria-expanded={savingOptionId === opt.id}
      onClick={() => setSavingOptionId((v) => (v === opt.id ? null : opt.id))}
      className={SMALL_BTN}
    >
      Save as set
    </button>
  );
  const saveForm = (opt: FilterOption) =>
    savingOptionId === opt.id && (
      <SaveStudySetForm
        defaultName={studySetDefaultName({
          deckNames: deckIds.length === 0 ? [] : [deckName],
          categories,
          labelOf,
          ...(opt.id === 'custom' ? { stateNames: chosenStateNames } : { presetName: opt.label }),
        })}
        onCancel={() => setSavingOptionId(null)}
        onSave={(name, mode) => {
          if (saveStudySet(deps, { setId: uuidv7(), name, filter: opt.filter, mode })) {
            setSavingOptionId(null);
          }
        }}
      />
    );

  const custom = options[0]?.id === 'custom' ? options[0] : undefined;
  const presets = custom ? options.slice(1) : options;

  return (
    <div
      ref={backRef}
      {...BACK_DISMISS_PROPS}
      aria-label="Filter"
      data-testid="study-filter-panel"
      className="flex shrink-0 flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold">Filter</h2>
          <p className="text-xs text-[var(--muted)]">
            Scope: <span data-testid="study-filter-scope">{deckName}</span>
          </p>
        </div>
        <button
          type="button"
          data-testid="study-filter-close"
          onClick={onClose}
          className={SMALL_BTN}
        >
          Close
        </button>
      </div>

      <h3 className={SECTION_HEADING}>Tags</h3>
      <CategoryPicker
        categories={categoryOptions}
        value={categories}
        onChange={setCategories}
        testIdPrefix="study-filter-category"
        inline
      />

      <fieldset>
        <legend className={`${SECTION_HEADING} mb-3`}>Cards</legend>
        <div className="flex flex-wrap gap-1.5">
          {stateChips.map((kind) => {
            const on = states.includes(kind);
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={on}
                data-testid={`study-filter-state-${kind}`}
                onClick={() => toggleState(kind)}
                className={`${CHIP} ${on ? CHIP_ON : CHIP_OFF}`}
              >
                {stateName(kind)}
              </button>
            );
          })}
        </div>
      </fieldset>

      {custom && (
        <div data-testid="study-filter-actions" className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="study-filter-start-custom"
              disabled={countOf('custom').dueNow === 0}
              onClick={() => onStart({ label: custom.label, filter: custom.filter })}
              className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40"
            >
              Study {countOf('custom').dueNow} due
            </button>
            <button
              type="button"
              data-testid="study-filter-practice-custom"
              disabled={countOf('custom').matching === 0}
              onClick={() => startPractice(custom.label, custom.filter)}
              className={`${SMALL_BTN} py-1.5 disabled:opacity-40`}
            >
              Practice all {countOf('custom').matching}
            </button>
            {saveToggle(custom)}
          </div>
          {saveForm(custom)}
        </div>
      )}

      <h3 className={`${SECTION_HEADING} mt-2`}>More ways to study</h3>
      <ul className="flex flex-col gap-2">
        {presets.map((opt) => {
          const c = countOf(opt.id);
          return (
            <li key={opt.id}>
              <button
                type="button"
                data-testid={`study-filter-start-${opt.id}`}
                onClick={() => onStart({ label: opt.label, filter: opt.filter })}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-3 py-2 text-left hover:bg-[var(--surface-2)]"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{opt.label}</span>
                  <span className="block text-xs text-[var(--muted)]">{opt.description}</span>
                </span>
                <span
                  data-testid={`study-filter-count-${opt.id}`}
                  className="shrink-0 text-right text-xs tabular-nums text-[var(--muted)]"
                >
                  {c.dueNow} due · {c.matching} cards
                </span>
              </button>
              <div className="mt-1 flex justify-end gap-1">
                <button
                  type="button"
                  data-testid={`study-filter-practice-${opt.id}`}
                  disabled={c.matching === 0}
                  onClick={() => startPractice(opt.label, opt.filter)}
                  className={`${SMALL_BTN} disabled:opacity-40`}
                >
                  Practice
                </button>
                {saveToggle(opt)}
              </div>
              {saveForm(opt)}
            </li>
          );
        })}
      </ul>

      <StudySetsSection
        state={state}
        stateVersion={stateVersion}
        deps={deps}
        deckId={deckId}
        onStudy={studySet}
      />

      <CustomStudySection
        state={state}
        stateVersion={stateVersion}
        deps={deps}
        deckIds={deckIds}
        filter={baseFilter}
        onStart={onStart}
        onDone={onClose}
      />
    </div>
  );
}
