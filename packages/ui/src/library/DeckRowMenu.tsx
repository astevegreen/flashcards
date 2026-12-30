import type { ReactNode } from 'react';
import { PopoverMenu, type PopoverMenuItem } from '../layout/PopoverMenu.tsx';

const ITEM_CLASS =
  'w-full rounded-lg px-3 py-2 text-left font-medium hover:bg-[var(--surface-2)] pointer-coarse:min-h-11';

/** The id of a deck row's ⋯ button, for giving focus back to it. */
export const deckMenuButtonId = (deckId: string): string => `deck-menu-btn-${deckId}`;

/**
 * A deck row's ⋯ menu: everything but Study, so the row stays a name, one line of counts and one
 * main button. The study direction and card type controls come in as `children`.
 *
 * A row can sit anywhere on the screen, so the menu takes the side with more room, and its height
 * never shrinks to a sliver below a low row: at that floor it overflows, which makes it flip up.
 */
export function DeckRowMenu({
  deckId,
  deckName,
  optionsOpen,
  onViewCards,
  onOpenMap,
  onAddCard,
  onToggleOptions,
  children,
}: Readonly<{
  deckId: string;
  deckName: string;
  optionsOpen: boolean;
  onViewCards: (() => void) | undefined;
  onOpenMap: () => void;
  onAddCard: () => void;
  onToggleOptions: () => void;
  children: ReactNode;
}>) {
  const items: PopoverMenuItem[] = [
    {
      testId: `deck-map-btn-${deckId}`,
      label: 'Map',
      onSelect: onOpenMap,
      className: ITEM_CLASS,
    },
    {
      testId: `add-card-${deckId}`,
      label: 'Add card',
      onSelect: onAddCard,
      className: ITEM_CLASS,
    },
    {
      testId: `deck-options-btn-${deckId}`,
      label: optionsOpen ? 'Hide options' : 'Options',
      ariaExpanded: optionsOpen,
      onSelect: onToggleOptions,
      className: ITEM_CLASS,
    },
  ];
  if (onViewCards) {
    items.unshift({
      testId: `view-words-${deckId}`,
      label: 'View cards',
      onSelect: onViewCards,
      className: ITEM_CLASS,
    });
  }
  return (
    <PopoverMenu
      wrapClassName="relative shrink-0"
      triggerId={deckMenuButtonId(deckId)}
      triggerTestId={`deck-menu-btn-${deckId}`}
      triggerLabel="⋯"
      triggerAriaLabel={`More for ${deckName}`}
      triggerTitle="More"
      triggerClassName="rounded-lg px-3 py-1.5 text-base font-bold leading-none text-[var(--fg)] hover:bg-[var(--surface-2)] pointer-coarse:min-h-11"
      menuTestId={`deck-menu-${deckId}`}
      menuAriaLabel={`More for ${deckName}`}
      menuWidthClass="w-60 max-h-[calc(100dvh-8rem)] overflow-y-auto supports-[position-area:block-end]:max-h-[max(100%-0.5rem,min(19rem,40dvh))] [position-try-order:most-height]"
      items={items}
    >
      <div className="mb-1 flex flex-col gap-2 border-b border-[var(--border)] px-3 pb-3 pt-1.5">
        {children}
      </div>
    </PopoverMenu>
  );
}
