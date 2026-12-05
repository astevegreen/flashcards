/** The "each tab becomes its own deck" notice shown before a Sheet is linked or a workbook imported. */
export function TabsNotice({ text }: Readonly<{ text: string }>) {
  return (
    <p
      role="note"
      data-testid="tabs-become-decks-notice"
      className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[11px] break-words"
    >
      {text}
    </p>
  );
}
