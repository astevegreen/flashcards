import { PopoverMenu } from '../layout/PopoverMenu.tsx';

export interface LibraryOptionsMenuProps {
  showTagManager: boolean;
  showTagsGuide: boolean;
  showDuplicates: boolean;
  onToggleTagManager: () => void;
  onToggleTagsGuide: () => void;
  onToggleDuplicates: () => void;
}

/**
 * Library "Options ▾" dropdown menu (Manage tags, How tags work, Find duplicates).
 */
export function LibraryOptionsMenu({
  showTagManager,
  showTagsGuide,
  showDuplicates,
  onToggleTagManager,
  onToggleTagsGuide,
  onToggleDuplicates,
}: Readonly<LibraryOptionsMenuProps>) {
  const anyActive = showTagManager || showTagsGuide || showDuplicates;
  const itemClass =
    'flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium text-[var(--fg)] hover:bg-[var(--surface-2)]';

  return (
    <PopoverMenu
      wrapClassName="relative min-w-0 sm:shrink-0"
      triggerTestId="browse-options-btn"
      triggerLabel="Options ▾"
      triggerClassName={`min-h-11 w-full rounded-xl border px-4 py-2 text-center text-sm font-semibold transition-colors sm:w-auto ${
        anyActive
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
          : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--surface-2)]'
      }`}
      menuTestId="browse-options-menu"
      menuAriaLabel="Library options"
      menuWidthClass="w-52"
      items={[
        {
          testId: 'open-tag-manager',
          label: 'Manage tags',
          ariaExpanded: showTagManager,
          onSelect: onToggleTagManager,
          className: itemClass,
        },
        {
          testId: 'open-tags-guide',
          label: 'How tags work',
          ariaExpanded: showTagsGuide,
          onSelect: onToggleTagsGuide,
          className: itemClass,
        },
        {
          testId: 'open-duplicate-finder',
          label: 'Find duplicates',
          ariaExpanded: showDuplicates,
          onSelect: onToggleDuplicates,
          className: itemClass,
        },
      ]}
    />
  );
}
