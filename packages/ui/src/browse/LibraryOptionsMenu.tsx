import { useEffect, useId, useRef, useState } from 'react';

const supportsPopover =
  typeof HTMLElement !== 'undefined' &&
  Object.hasOwn(HTMLElement.prototype, 'popover') &&
  typeof HTMLElement.prototype.hidePopover === 'function';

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
 * Uses Popover API + CSS Anchor Positioning gated behind `@supports (position-area: block-end)`
 * with a light-dismiss fallback when Popover is unavailable (modern-web-guidance: viewport-aware-dropdowns).
 */
export function LibraryOptionsMenu({
  showTagManager,
  showTagsGuide,
  showDuplicates,
  onToggleTagManager,
  onToggleTagsGuide,
  onToggleDuplicates,
}: Readonly<LibraryOptionsMenuProps>) {
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (supportsPopover || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const close = () => {
    if (supportsPopover) menuRef.current?.hidePopover();
    else setOpen(false);
  };

  const anyActive = showTagManager || showTagsGuide || showDuplicates;
  const itemClass =
    'flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium text-[var(--fg)] hover:bg-[var(--surface-2)]';

  return (
    <div ref={wrapRef} className="relative min-w-0 sm:shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="browse-options-btn"
        popoverTarget={supportsPopover ? menuId : undefined}
        aria-expanded={supportsPopover ? undefined : open}
        aria-controls={supportsPopover ? undefined : menuId}
        onClick={supportsPopover ? undefined : () => setOpen((v) => !v)}
        className={`min-h-11 w-full rounded-xl border px-4 py-2 text-center text-sm font-semibold transition-colors sm:w-auto ${
          anyActive
            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--fg)] hover:bg-[var(--surface-2)]'
        }`}
      >
        Options ▾
      </button>
      <div
        id={menuId}
        ref={menuRef}
        popover={supportsPopover ? 'auto' : undefined}
        hidden={supportsPopover ? undefined : !open}
        role="group"
        aria-label="Library options"
        data-testid="browse-options-menu"
        className={`w-52 max-w-[90vw] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--fg)] shadow-lg ${
          supportsPopover
            ? 'supports-[position-area:block-end]:inset-auto supports-[position-area:block-end]:m-0 supports-[position-area:block-end]:mt-1 supports-[position-area:block-end]:[position-area:block-end_span-inline-start] supports-[position-area:block-end]:[position-try-fallbacks:flip-block,flip-inline,flip-block_flip-inline]'
            : 'absolute right-0 top-full z-30 mt-1'
        }`}
      >
        <button
          type="button"
          data-testid="open-tag-manager"
          aria-expanded={showTagManager}
          onClick={() => {
            close();
            onToggleTagManager();
          }}
          className={itemClass}
        >
          Manage tags
        </button>
        <button
          type="button"
          data-testid="open-tags-guide"
          aria-expanded={showTagsGuide}
          onClick={() => {
            close();
            onToggleTagsGuide();
          }}
          className={itemClass}
        >
          How tags work
        </button>
        <button
          type="button"
          data-testid="open-duplicate-finder"
          aria-expanded={showDuplicates}
          onClick={() => {
            close();
            onToggleDuplicates();
          }}
          className={itemClass}
        >
          Find duplicates
        </button>
      </div>
    </div>
  );
}
