import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { PopoverMenuContext } from './popoverMenuContext.ts';

const SUPPORTS_POPOVER =
  typeof HTMLElement !== 'undefined' &&
  Object.hasOwn(HTMLElement.prototype, 'popover') &&
  typeof HTMLElement.prototype.hidePopover === 'function';

export interface PopoverMenuItem {
  testId: string;
  label: string;
  title?: string;
  disabled?: boolean;
  ariaExpanded?: boolean;
  onSelect: () => void;
  className: string;
}

export interface PopoverMenuProps {
  wrapClassName?: string;
  triggerId?: string;
  triggerTestId: string;
  triggerLabel: ReactNode;
  triggerAriaLabel?: string;
  triggerTitle?: string;
  triggerClassName: string;
  menuTestId: string;
  menuAriaLabel: string;
  menuWidthClass: string;
  blurTriggerOnClose?: boolean;
  items: readonly PopoverMenuItem[];
  /** Shown above the items; stays mounted while the menu is closed. */
  children?: ReactNode;
}

/**
 * Shared `popover="auto"` action menu with CSS Anchor Positioning gated behind
 * `@supports (position-area: block-end)` and a light-dismiss fallback when Popover is unavailable
 * (modern-web-guidance: viewport-aware-dropdowns).
 */
export function PopoverMenu({
  wrapClassName = 'relative',
  triggerId,
  triggerTestId,
  triggerLabel,
  triggerAriaLabel,
  triggerTitle,
  triggerClassName,
  menuTestId,
  menuAriaLabel,
  menuWidthClass,
  blurTriggerOnClose = false,
  items,
  children,
}: Readonly<PopoverMenuProps>) {
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [visit, setVisit] = useState(0);

  useEffect(() => {
    if (SUPPORTS_POPOVER || !open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      setVisit((v) => v + 1);
      if (blurTriggerOnClose) triggerRef.current?.blur();
      else triggerRef.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
      setVisit((v) => v + 1);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, blurTriggerOnClose]);

  const close = () => {
    if (SUPPORTS_POPOVER) menuRef.current?.hidePopover();
    else {
      setOpen(false);
      setVisit((v) => v + 1);
    }
    if (blurTriggerOnClose) triggerRef.current?.blur();
    // A native popover gives focus back by itself.
    else if (!SUPPORTS_POPOVER) triggerRef.current?.focus();
  };

  // Every way a native popover closes (an item, Escape, a tap outside, the trigger) ends here.
  // Escape and the trigger leave focus on the trigger, where Space / Enter would open it again.
  const onToggle = (e: React.ToggleEvent<HTMLDivElement>) => {
    if (e.newState !== 'closed') return;
    setVisit((v) => v + 1);
    if (blurTriggerOnClose && document.activeElement === triggerRef.current) {
      triggerRef.current?.blur();
    }
  };

  const positionClass = SUPPORTS_POPOVER
    ? 'supports-[position-area:block-end]:inset-auto supports-[position-area:block-end]:m-0 supports-[position-area:block-end]:mt-1 supports-[position-area:block-end]:[position-area:block-end_span-inline-start] supports-[position-area:block-end]:[position-try-fallbacks:flip-block,flip-inline,flip-block_flip-inline]'
    : 'absolute right-0 top-full z-30 mt-1';

  return (
    <div ref={wrapRef} className={wrapClassName}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        data-testid={triggerTestId}
        aria-label={triggerAriaLabel}
        title={triggerTitle}
        popoverTarget={SUPPORTS_POPOVER ? menuId : undefined}
        aria-expanded={SUPPORTS_POPOVER ? undefined : open}
        aria-controls={SUPPORTS_POPOVER ? undefined : menuId}
        onClick={SUPPORTS_POPOVER ? undefined : () => (open ? close() : setOpen(true))}
        className={triggerClassName}
      >
        {triggerLabel}
      </button>
      <div
        id={menuId}
        ref={menuRef}
        popover={SUPPORTS_POPOVER ? 'auto' : undefined}
        hidden={SUPPORTS_POPOVER ? undefined : !open}
        onToggle={onToggle}
        aria-label={menuAriaLabel}
        data-testid={menuTestId}
        className={`${menuWidthClass} max-w-[90vw] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-sm text-[var(--fg)] shadow-lg ${positionClass}`}
      >
        {children !== undefined && (
          <PopoverMenuContext value={{ visit, close }}>{children}</PopoverMenuContext>
        )}
        {items.map((item) => (
          <button
            key={item.testId}
            type="button"
            data-testid={item.testId}
            title={item.title}
            disabled={item.disabled}
            aria-expanded={item.ariaExpanded}
            onClick={() => {
              close();
              item.onSelect();
            }}
            className={item.className}
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
