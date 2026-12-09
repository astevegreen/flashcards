import { useId, useRef, useState } from 'react';

const supportsPopover =
  typeof HTMLElement !== 'undefined' &&
  Object.hasOwn(HTMLElement.prototype, 'popover') &&
  typeof HTMLElement.prototype.hidePopover === 'function';

/**
 * The Study header's ⋯ menu on phones narrower than 400 px, where the header has no room for Edit
 * beside the deck, Filter and study options (it wrapped to a second row at 320 px). Wider screens
 * hide it and keep the Edit button; E edits everywhere.
 */
export function StudyMoreMenu({ onEdit }: Readonly<{ onEdit: () => void }>) {
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const close = () => {
    if (supportsPopover) menuRef.current?.hidePopover();
    else setOpen(false);
    // Drop focus from the trigger, so Space / Enter reveal the card again.
    triggerRef.current?.blur();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="study-more-menu-btn"
        aria-label="More actions"
        title="More actions"
        popoverTarget={supportsPopover ? menuId : undefined}
        aria-expanded={supportsPopover ? undefined : open}
        onClick={supportsPopover ? undefined : () => setOpen((v) => !v)}
        className="ml-auto shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-bold leading-none text-[var(--fg)] hover:bg-[var(--surface-2)] min-[400px]:hidden"
      >
        ⋯
      </button>
      <div
        id={menuId}
        ref={menuRef}
        popover="auto"
        hidden={supportsPopover ? undefined : !open}
        role="group"
        aria-label="More actions"
        data-testid="study-more-menu"
        className="w-44 max-w-[90vw] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-sm text-[var(--fg)] shadow-lg supports-[position-area:block-end]:inset-auto supports-[position-area:block-end]:m-0 supports-[position-area:block-end]:mt-1 supports-[position-area:block-end]:[position-area:block-end_span-inline-start] supports-[position-area:block-end]:[position-try-fallbacks:flip-block,flip-inline]"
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
    </>
  );
}
