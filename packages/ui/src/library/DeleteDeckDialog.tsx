import { useEffect, useId, useRef } from 'react';

/** What the person chose: delete the deck, or back out (writes nothing). */
export type DeleteDeckAnswer = 'delete' | 'cancel';

export interface DeleteDeckDialogProps {
  /** The deck's name. */
  name: string;
  /** How many cards the deck makes (`deckCardCount.ts`). */
  cardCount: number;
  /** Called once; no argument (a chunk that can't load) means cancel, as Escape does. */
  onAnswer: (answer?: DeleteDeckAnswer) => void;
}

/**
 * Confirms deleting an archived deck for good: its notes, cards and review history go on every
 * synced device and can't come back. A native modal `<dialog>` opened with `showModal()`; loaded
 * lazily.
 */
export default function DeleteDeckDialog({
  name,
  cardCount,
  onAnswer,
}: Readonly<DeleteDeckDialogProps>) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const answeredRef = useRef(false);
  const titleId = useId();
  const cards = cardCount === 1 ? '1 card' : `${cardCount} cards`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const answer = (choice: DeleteDeckAnswer) => {
    if (answeredRef.current) return;
    answeredRef.current = true;
    onAnswer(choice);
    dialogRef.current?.close();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-testid="delete-deck-dialog"
      className="flash-dialog m-auto w-[min(92vw,28rem)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--fg)] shadow-2xl"
      onClose={() => answer('cancel')}
    >
      <h2 id={titleId} className="text-base font-semibold break-words">
        Delete “{name}” permanently?
      </h2>
      <p className="mt-2 text-sm text-[var(--muted)]">
        This removes the deck, its {cards} and their review history from every synced device. It
        can&apos;t be undone.
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          autoFocus
          data-testid="delete-deck-cancel"
          className="min-h-11 rounded-xl border border-[var(--border)] px-4 text-sm"
          onClick={() => answer('cancel')}
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="delete-deck-confirm"
          className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white"
          onClick={() => answer('delete')}
        >
          Delete deck
        </button>
      </div>
    </dialog>
  );
}
