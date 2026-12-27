import {
  compareCodeUnits,
  type CategoryCount,
  type CategoryCriterion,
  type CategoryMatchMode,
} from '@flash/core';
import { useState, type ReactNode } from 'react';

export interface CategoryPickerProps {
  categories: readonly CategoryCount[];
  value: CategoryCriterion | undefined;
  onChange: (next: CategoryCriterion | undefined) => void;
  /** Extra virtual categories (e.g. `leech`) shown after the note tags. */
  virtualCategories?: readonly CategoryCount[];
  testIdPrefix?: string;
  defaultOpen?: boolean;
  /**
   * Always open, with no Tags toggle (the Study filter panel): Match and Clear show once a tag is
   * chosen, search once there are more than {@link INLINE_SEARCH_MIN} tags.
   */
  inline?: boolean;
  /** Optional control rendered in-line beside the Tags toggle (e.g. Library "Options" menu). */
  headerAction?: ReactNode;
}

export const INLINE_SEARCH_MIN = 8;

const MODES: ReadonlyArray<{ mode: CategoryMatchMode; label: string; hint: string }> = [
  { mode: 'any', label: 'Any', hint: 'Notes with at least one selected tag' },
  { mode: 'all', label: 'All', hint: 'Notes with every selected tag' },
  { mode: 'none', label: 'None', hint: 'Notes with none of the selected tags' },
];

/** `a::b::` for `a::b::c`, `''` for a top-level tag. */
function parentPath(tag: string): string {
  const cut = tag.lastIndexOf('::');
  return cut < 0 ? '' : tag.slice(0, cut + 2);
}

/**
 * The tag chips to show for a search: tags containing `query` (case ignored, `::` paths included),
 * plus every selected tag, so a choice never disappears from view while you search.
 */
export function filterTagOptions(
  options: readonly CategoryCount[],
  query: string,
  selected: ReadonlySet<string>,
): CategoryCount[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...options];
  return options.filter((c) => selected.has(c.tag) || c.tag.toLowerCase().includes(needle));
}

/**
 * Multi-select category (note tag) filter with any / all / none matching (Phase 9).
 * Tags are plain text rendered through React, never as HTML (§13).
 */
export function CategoryPicker({
  categories,
  value,
  onChange,
  virtualCategories = [],
  testIdPrefix = 'category',
  defaultOpen = false,
  inline = false,
  headerAction,
}: Readonly<CategoryPickerProps>) {
  const [open, setOpen] = useState(defaultOpen);
  // Remember the chosen mode even while no tag is selected (an empty criterion is `undefined`).
  const [pendingMode, setPendingMode] = useState<CategoryMatchMode>(value?.mode ?? 'any');
  const selected = new Set(value?.tags ?? []);
  const mode: CategoryMatchMode = value?.mode ?? pendingMode;

  const update = (tags: Set<string>, nextMode: CategoryMatchMode) => {
    setPendingMode(nextMode);
    onChange(
      tags.size > 0 ? { mode: nextMode, tags: [...tags].sort(compareCodeUnits) } : undefined,
    );
  };

  const toggleTag = (tag: string) => {
    const next = new Set(selected);
    if (next.has(tag)) next.delete(tag);
    else next.add(tag);
    update(next, mode);
  };

  const options = [...categories, ...virtualCategories];
  const [query, setQuery] = useState('');
  const shown = filterTagOptions(options, query, selected);
  const showModes = !inline || selected.size > 0;
  const showSearch = options.length > (inline ? INLINE_SEARCH_MIN : 0);

  const activeTone = 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]';
  const idleTone = headerAction
    ? 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--surface-2)]'
    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--fg)]';
  const toggleSize = headerAction
    ? 'min-h-11 rounded-xl border px-4 py-2 text-center text-sm font-semibold transition-colors sm:w-auto'
    : 'rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors';
  const toggleButton = (
    <button
      type="button"
      data-testid={`${testIdPrefix}-toggle`}
      aria-expanded={open}
      onClick={() => setOpen((v) => !v)}
      className={`${toggleSize} ${selected.size > 0 ? activeTone : idleTone}`}
    >
      Tags{selected.size > 0 ? ` · ${mode} of ${selected.size}` : ''}
    </button>
  );

  return (
    <div className="flex flex-col gap-2">
      {!inline &&
        (headerAction ? (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            {toggleButton}
            {headerAction}
          </div>
        ) : (
          toggleButton
        ))}

      {(inline || open) && (
        <div
          role="group"
          aria-label="Tag filter"
          data-testid={`${testIdPrefix}-panel`}
          className={
            inline
              ? 'flex w-full flex-col gap-2'
              : 'flex w-full flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3'
          }
        >
          {showModes && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[var(--muted)]">Match</span>
              <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5 text-xs font-semibold">
                {MODES.map((m) => (
                  <button
                    key={m.mode}
                    type="button"
                    title={m.hint}
                    aria-pressed={mode === m.mode}
                    data-testid={`${testIdPrefix}-mode-${m.mode}`}
                    onClick={() => update(selected, m.mode)}
                    className={`rounded-md px-2 py-0.5 ${
                      mode === m.mode
                        ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                        : 'text-[var(--muted)] hover:text-[var(--fg)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {selected.size > 0 && (
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-clear`}
                  onClick={() => onChange(undefined)}
                  className="ml-auto text-xs font-medium text-[var(--muted)] underline hover:text-[var(--fg)]"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {showSearch && (
            <input
              type="search"
              aria-label="Search tags"
              placeholder="Search tags"
              data-testid={`${testIdPrefix}-search`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs"
            />
          )}

          {options.length === 0 || shown.length === 0 ? (
            <p data-testid={`${testIdPrefix}-empty`} className="text-xs text-[var(--muted)]">
              {options.length === 0 ? 'No tags yet.' : 'No tags match.'}
            </p>
          ) : (
            <ul className="flex max-h-[50vh] flex-wrap gap-1.5 overflow-y-auto">
              {shown.map((c) => {
                const checked = selected.has(c.tag);
                return (
                  <li key={c.tag}>
                    <label
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${
                        checked
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border)] text-[var(--fg)] hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={checked}
                        data-testid={`${testIdPrefix}-option-${c.tag}`}
                        onChange={() => toggleTag(c.tag)}
                      />
                      <span>
                        {/* `::` hierarchy: dim the parent path so siblings read as a group. */}#
                        <span className="opacity-60">{parentPath(c.tag)}</span>
                        {c.tag.slice(parentPath(c.tag).length)}
                      </span>
                      <span className="tabular-nums text-[var(--muted)]">{c.noteCount}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
