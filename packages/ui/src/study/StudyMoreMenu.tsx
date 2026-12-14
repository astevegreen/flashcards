import { useEffect, useId, useRef, useState } from 'react';

const supportsPopover =
  typeof HTMLElement !== 'undefined' &&
  Object.hasOwn(HTMLElement.prototype, 'popover') &&
  typeof HTMLElement.prototype.hidePopover === 'function';

/**
 * The Study header's ⋯ menu on phones narrower than 400 px, where the header has no room for Edit
 * beside the deck, Filter and study options (it wrapped to a second row at 320 px). Wider screens
 * hide it and keep the Edit button; E edits everywhere. Without the Popover API the menu drops
 * below the button (out of the header's flow) and closes on Escape or a tap outside.
 */
export function StudyMoreMenu({ onEdit }: Readonly<{ onEdit: () => void }>) {
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  // The fallback's light dismiss, which `popover="auto"` gives for free.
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
    // Drop focus from the trigger, so Space / Enter reveal the card again.
    triggerRef.current?.blur();
  };

  return (
    <div ref={wrapRef} className="relative shrink-0 min-[400px]:hidden">
      <button
        ref={triggerRef}
        type="button"
        data-testid="study-more-menu-btn"
        aria-label="More actions"
        title="More actions"
        popoverTarget={supportsPopover ? menuId : undefined}
        aria-expanded={supportsPopover ? undefined : open}
        aria-controls={supportsPopover ? undefined : menuId}
        onClick={supportsPopover ? undefined : () => setOpen((v) => !v)}
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-bold leading-none text-[var(--fg)] hover:bg-[var(--surface-2)] pointer-coarse:min-h-11"
      >
        ⋯
      </button>
      <div
        id={menuId}
        ref={menuRef}
        popover={supportsPopover ? 'auto' : undefined}
        hidden={supportsPopover ? undefined : !open}
        role="group"
        aria-label="More actions"
        data-testid="study-more-menu"
        className={`w-44 max-w-[90vw] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-sm text-[var(--fg)] shadow-lg ${
          supportsPopover
            ? 'supports-[position-area:block-end]:inset-auto supports-[position-area:block-end]:m-0 supports-[position-area:block-end]:mt-1 supports-[position-area:block-end]:[position-area:block-end_span-inline-start] supports-[position-area:block-end]:[position-try-fallbacks:flip-block,flip-inline]'
            : 'absolute right-0 top-full z-30 mt-1'
        }`}
      >
        <button
          type="button"
          data-testid="study-more-edit"
          onClick={() => {
            close();
            onEdit();
          }}
          className="w-full rounded-lg px-3 py-2 text-left font-medium hover:bg-[var(--surface-2)]"
        >
          Edit note
        </button>
      </div>
    </div>
  );
}
