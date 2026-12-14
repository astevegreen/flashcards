import { PopoverMenu } from '../layout/PopoverMenu.tsx';

/**
 * The Study header's ⋯ menu on phones narrower than 400 px, where the header has no room for Edit
 * beside the deck, Filter and study options (it wrapped to a second row at 320 px). Wider screens
 * hide it and keep the Edit button; E edits everywhere.
 */
export function StudyMoreMenu({ onEdit }: Readonly<{ onEdit: () => void }>) {
  return (
    <PopoverMenu
      wrapClassName="relative shrink-0 min-[400px]:hidden"
      triggerTestId="study-more-menu-btn"
      triggerLabel="⋯"
      triggerAriaLabel="More actions"
      triggerTitle="More actions"
      triggerClassName="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-bold leading-none text-[var(--fg)] hover:bg-[var(--surface-2)] pointer-coarse:min-h-11"
      menuTestId="study-more-menu"
      menuAriaLabel="More actions"
      menuWidthClass="w-44"
      blurTriggerOnClose
      items={[
        {
          testId: 'study-more-edit',
          label: 'Edit note',
          onSelect: onEdit,
          className:
            'w-full rounded-lg px-3 py-2 text-left font-medium hover:bg-[var(--surface-2)]',
        },
      ]}
    />
  );
}
