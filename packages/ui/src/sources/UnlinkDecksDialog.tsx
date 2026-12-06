import { useEffect, useId, useRef } from 'react';

/** What the person chose: keep the decks, archive them, or back out (writes nothing). */
export type UnlinkDecksAnswer = 'archive' | 'keep' | 'cancel';

export interface UnlinkDecksDialogProps {
  /**
   * `unlink`: asked by Unlink in the Sources panel, before anything is written: Cancel, Keep decks,
   * or Unlink and archive. `archive`: asked by an unlinked deck's "archived" flag on the Decks
   * screen, whose source is already gone: Cancel or Archive deck.
   */
  mode: 'unlink' | 'archive';
  /** The source's name (`unlink`) or the deck's (`archive`). */
  name: string;
  /** The decks made from the source, which the archive choice archives. */
  deckNames: readonly string[];
  /** Called once; no argument (a chunk that can't load) means cancel, as Escape does. */
  onAnswer: (answer?: UnlinkDecksAnswer) => void;
}

/**
 * Asks whether the decks a linked source made should go too. Unlink keeps decks and their reviews
 * unless the person picks archive; archiving hides them on every device, and the deck's Restore
 * brings them back. A native modal `<dialog>` opened with `showModal()`; loaded lazily.
 */
export default function UnlinkDecksDialog({
  mode,
  name,
  deckNames,
  onAnswer,
}: Readonly<UnlinkDecksDialogProps>) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const answeredRef = useRef(false);
  const titleId = useId();
  const count = deckNames.length;
  const plural = count !== 1;
  const them = plural ? 'them' : 'it';
  const decksWord = plural ? 'decks' : 'deck';
  const madeWhat = plural ? `${count} decks` : 'deck';
  const their = plural ? 'their' : 'its';
  const archiveLabel = mode === 'archive' ? 'Archive deck' : `Unlink and archive ${decksWord}`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const answer = (choice: UnlinkDecksAnswer) => {
    if (answeredRef.current) return;
    answeredRef.current = true;
    onAnswer(choice);
    dialogRef.current?.close();
  };

  const body =
    mode === 'unlink'
      ? `It made the ${madeWhat} below. Archive ${them} as well, or keep ${them} with ${their} review history?`
      : 'Its linked source was unlinked, so it no longer updates.';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-testid="unlink-decks-dialog"
      className="flash-dialog m-auto w-[min(92vw,28rem)] rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--fg)] shadow-2xl"
      onClose={() => answer('cancel')}
    >
      <h2 id={titleId} className="text-base font-semibold break-words">
        {mode === 'unlink' ? `Unlink “${name}”?` : `Archive “${name}”?`}
      </h2>
      <p className="mt-2 text-sm text-[var(--muted)]">
        {body} Archived decks leave study on every device; you can restore them later.
      </p>
      {mode === 'unlink' && (
        <ul data-testid="unlink-decks-list" className="mt-2 max-h-40 overflow-y-auto text-sm">
          {deckNames.map((deckName, i) => (
            <li key={`${i}:${deckName}`} className="break-words">
              • {deckName}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          autoFocus
          data-testid="unlink-decks-cancel"
          className="min-h-11 rounded-xl border border-[var(--border)] px-4 text-sm"
          onClick={() => answer('cancel')}
        >
          Cancel
        </button>
        {mode === 'unlink' && (
          <button
            type="button"
            data-testid="unlink-decks-keep"
            className="min-h-11 rounded-xl border border-[var(--border)] px-4 text-sm"
            onClick={() => answer('keep')}
          >
            Keep {decksWord}
          </button>
        )}
        <button
          type="button"
          data-testid="unlink-decks-archive"
          className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white"
          onClick={() => answer('archive')}
        >
          {archiveLabel}
        </button>
      </div>
    </dialog>
  );
}
