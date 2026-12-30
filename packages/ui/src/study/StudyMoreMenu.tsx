import { PopoverMenu, type PopoverMenuItem } from '../layout/PopoverMenu.tsx';
import type { ShownCounts } from './dueCounts.ts';
import type { ActiveStudyFilter } from './filterStore.ts';
import { StudyOptionsBar } from './StudyOptionsBar.tsx';

const ITEM_CLASS =
  'w-full rounded-lg px-3 py-2 text-left font-medium hover:bg-[var(--surface-2)] disabled:opacity-40';

export interface StudyMoreMenuProps {
  counts: ShownCounts;
  /** The card on screen, as "Deck · Card type". */
  cardLabel: string | undefined;
  /** The Study deck selection (`activeDeckId`). */
  deckId: string | undefined;
  studyFilter: ActiveStudyFilter | undefined;
  filterOpen: boolean;
  /** Left out while a filter runs: its chip in the header clears it. */
  onFilter: (() => void) | undefined;
  onEdit: (() => void) | undefined;
  /** Left out when the card has no ruby; `fixed` when its layout decides what shows. */
  ruby: { shown: boolean; fixed: boolean; onToggle: () => void } | undefined;
  onPlaySlowly: (() => void) | undefined;
  onUndo: (() => void) | undefined;
  onRedo: (() => void) | undefined;
}

/**
 * The Study header's ⋯ menu: everything that is not needed for each card, so the header stays one
 * slim row. Its contents stay mounted while it is closed, because `StudyOptionsBar` applies the
 * default study method and ends practice sessions in its effects.
 */
export function StudyMoreMenu({
  counts,
  cardLabel,
  deckId,
  studyFilter,
  filterOpen,
  onFilter,
  onEdit,
  ruby,
  onPlaySlowly,
  onUndo,
  onRedo,
}: Readonly<StudyMoreMenuProps>) {
  const items: PopoverMenuItem[] = [];
  const add = (
    testId: string,
    label: string,
    title: string,
    onSelect: (() => void) | undefined,
    more?: Partial<PopoverMenuItem>,
  ) => {
    if (onSelect) items.push({ testId, label, title, onSelect, className: ITEM_CLASS, ...more });
  };
  add('study-filter-btn', 'Filter', 'Filter, study sets, custom study', onFilter, {
    ariaExpanded: filterOpen,
  });
  add('study-edit', 'Edit note', 'Edit note (E)', onEdit);
  add(
    'study-ruby',
    ruby?.shown ? 'Hide readings' : 'Show readings',
    ruby?.fixed
      ? 'This layout shows readings or bases only (set in Deck options)'
      : 'Toggle furigana / reading hints (F)',
    ruby?.onToggle,
    { disabled: ruby?.fixed === true },
  );
  add('study-audio-slow', 'Play slowly (0.75×)', 'Play slowly at 0.75× (S)', onPlaySlowly);
  add('study-undo', 'Undo last answer', 'Back to the last card (Z)', onUndo);
  add('study-redo', 'Redo', 'Redo the undone review (Ctrl+Shift+Z)', onRedo);

  return (
    <PopoverMenu
      wrapClassName="relative shrink-0"
      triggerTestId="study-more-menu-btn"
      triggerLabel="⋯"
      triggerAriaLabel="More actions"
      triggerTitle="More actions"
      triggerClassName="rounded-xl px-3 py-1.5 text-base font-bold leading-none text-[var(--fg)] hover:bg-[var(--surface-2)] pointer-coarse:min-h-11"
      menuTestId="study-more-menu"
      menuAriaLabel="More actions"
      menuWidthClass="w-64 max-h-[calc(100dvh-8rem)] overflow-y-auto supports-[position-area:block-end]:max-h-[calc(100%-0.5rem)]"
      blurTriggerOnClose
      items={items}
    >
      <div className="px-3 pb-2 pt-1.5 text-xs text-[var(--muted)]">
        <p data-testid="study-counts" className="font-medium tabular-nums text-[var(--fg)]">
          <span data-testid="count-new">{counts.new}</span> new ·{' '}
          <span data-testid="count-learning">{counts.learning}</span> learning ·{' '}
          <span data-testid="count-due">{counts.due}</span> due
        </p>
        {counts.learningLater ? (
          <p data-testid="count-learning-later">{counts.learningLater} later today</p>
        ) : null}
        {cardLabel && (
          <p data-testid="study-card-label" className="mt-1 break-words">
            {cardLabel}
          </p>
        )}
      </div>
      <StudyOptionsBar deckId={deckId} studyFilter={studyFilter} />
    </PopoverMenu>
  );
}
