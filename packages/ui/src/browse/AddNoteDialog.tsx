import {
  compareCodeUnits,
  createDeckDuplicateIndex,
  deckNoteType,
  newNoteRequiredFields,
  planNewNote,
  uuidv7,
  type Deck,
  type Note,
} from '@flash/core';
import { useId, useMemo, useState } from 'react';
import { NoteEditDialog } from '../components/NoteEditDialog.tsx';
import { useApp } from '../state/AppContext.tsx';
import { eventTimeMs } from '../state/useNow.ts';

/** The deck the last card was added to, remembered on this device for the Library deck picker. */
const LAST_DECK_STORAGE_KEY = 'flash:addCard:lastDeck';

function readLastDeck(): string | undefined {
  try {
    return globalThis.localStorage?.getItem(LAST_DECK_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeLastDeck(deckId: string): void {
  try {
    globalThis.localStorage?.setItem(LAST_DECK_STORAGE_KEY, deckId);
  } catch {
    // Storage blocked (private mode, quota): remembering is a convenience only.
  }
}

/** A blank draft for the editor; a new object each time, which clears the editor's fields. */
function blankNote(deckId: string, tags: readonly string[]): Note {
  return {
    id: '',
    deck_id: deckId,
    fields: {},
    tags: [...tags],
    source_key: '',
    provenance: { source: 'user', reviewed: true },
    archived: false,
    created_order: 0,
  };
}

export interface AddNoteDialogProps {
  /** The deck to add to. Without one (Library on "All Decks") the dialog shows a deck picker. */
  deckId?: string | undefined;
  onClose: () => void;
}

/**
 * "Add card": the note editor opened empty, with the fields of the deck's note type. Save
 * appends one `NoteUpserted` (`planNewNote` in `@flash/core`), so the card is in Library and in
 * the deck's Study queue at once. "Save and add another" keeps the dialog open, cleared, with
 * the same tags. A note with every front field empty is refused; an exact duplicate in the deck
 * is only warned about. Lazily loaded from Decks and Library, never part of the Study bundle.
 */
export function AddNoteDialog({ deckId, onClose }: Readonly<AddNoteDialogProps>) {
  const { state, stateVersion, emitEvents, getEventFactory } = useApp();
  const pickerId = useId();
  const decks = useMemo(
    () =>
      [...state.decks.values()]
        .filter((d) => !d.archived)
        .sort((a, b) => compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion],
  );
  const [pickedDeckId, setPickedDeckId] = useState<string>(() => {
    const last = readLastDeck();
    return decks.find((d) => d.id === last)?.id ?? decks[0]?.id ?? '';
  });
  const targetId = deckId ?? pickedDeckId;
  const deck: Deck | undefined = state.decks.get(targetId);
  const noteType = deckNoteType(state, deck);
  const [draft, setDraft] = useState<Note>(() => blankNote(targetId, []));
  const [status, setStatus] = useState<string | null>(null);

  const requiredFields = useMemo(
    () => (deck ? newNoteRequiredFields(state, deck) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, deck],
  );
  const duplicates = useMemo(
    () => createDeckDuplicateIndex(state, targetId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, targetId],
  );

  const labelOf = (key: string) => noteType?.fields.find((f) => f.key === key)?.label ?? key;

  const onCreate = (
    fields: Record<string, string>,
    tags: string[],
    another: boolean,
  ): string | null => {
    const nowMs = eventTimeMs();
    const plan = planNewNote(state, {
      deckId: targetId,
      fields,
      tags,
      sourceKey: uuidv7(nowMs),
      nowMs,
    });
    if (!plan.ok) {
      if (plan.error === 'unknown_deck') return 'Choose a deck to add the card to.';
      return `Fill in at least one of: ${plan.requiredFields.map(labelOf).join(', ')}.`;
    }
    emitEvents([getEventFactory().create('NoteUpserted', plan.payload, nowMs)]);
    writeLastDeck(targetId);
    if (another) {
      setDraft(blankNote(targetId, plan.payload.tags ?? []));
      setStatus(`Card added to ${deck?.name ?? 'the deck'}. Type the next one.`);
    }
    return null;
  };

  const warning = (fields: Readonly<Record<string, string>>): string | null => {
    if (duplicates.find(fields) === undefined) return null;
    const keyLabel = labelOf(duplicates.keyField ?? '');
    return `${deck?.name ?? 'This deck'} already has a card with this ${keyLabel.toLowerCase()}. You can still save it.`;
  };

  // A linked deck (Sheet, cloud file, subscription) archives notes its source no longer lists
  // when it refreshes, and a typed card is in no source.
  const linked = deck?.source !== undefined && deck.source.kind !== 'native';

  const header = (
    <>
      {deckId === undefined && (
        <label htmlFor={pickerId} className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-[var(--muted)]">Deck</span>
          <select
            id={pickerId}
            data-testid="add-note-deck-select"
            value={pickedDeckId}
            onChange={(e) => {
              setPickedDeckId(e.target.value);
              setStatus(null);
            }}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--fg)]"
          >
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.language})
              </option>
            ))}
          </select>
        </label>
      )}
      {linked && (
        <p
          data-testid="add-note-linked-notice"
          className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--muted)]"
        >
          This deck updates from its source. A card added only here may be archived the next time
          the deck updates: add it to the source too to keep it.
        </p>
      )}
    </>
  );

  return (
    <NoteEditDialog
      note={draft}
      noteType={noteType}
      onClose={onClose}
      add={{ header, requiredFields, warning, onCreate, status }}
    />
  );
}
