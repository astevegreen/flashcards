import { canCreateOrImportDeck, freeTierDeckCount } from '@flash/core/license';
import { useMemo, useState, type SyntheticEvent } from 'react';
import { useApp } from '../state/AppContext.tsx';
import { useLibraryActions } from '../state/libraryActions.ts';

/**
 * Decks › Import / Export / Create › Create: an empty deck from a name, note type and language.
 * Tables, pasted rows and files come in through the Import tab instead.
 */
export function CreateDeckForm({
  onStatus,
  onError,
}: Readonly<{ onStatus: (message: string) => void; onError: (message: string) => void }>) {
  const { state, stateVersion, entitlement } = useApp();
  const { createDeck } = useLibraryActions();
  const [name, setName] = useState('');
  const [noteTypeId, setNoteTypeId] = useState('preset:vocab-ko');
  const [language, setLanguage] = useState('ko');

  const noteTypes = useMemo(
    () => [...state.noteTypes.values()],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion],
  );

  const handleSubmit = (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const activeDecks = freeTierDeckCount(state.decks.values());
    const gate = canCreateOrImportDeck(activeDecks, entitlement);
    if (!gate.allowed) {
      onError(gate.reason ?? 'Free tier deck limit reached.');
      return;
    }
    createDeck(name, noteTypeId, language);
    setName('');
    onStatus(`Created deck "${trimmed}".`);
  };

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="create-deck-form"
      className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">Create New Deck</h3>
        <p className="text-xs text-[var(--muted)]">
          Start an empty deck and add cards to it. To bring in a spreadsheet, a file or pasted rows,
          use Import.
        </p>
      </div>
      <input
        type="text"
        aria-label="Deck name"
        data-testid="create-deck-name"
        placeholder="Deck name (e.g., TOPIK II Verbs)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
      />
      <div className="grid grid-cols-2 gap-2">
        <select
          aria-label="Note type"
          value={noteTypeId}
          onChange={(e) => setNoteTypeId(e.target.value)}
          className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs"
        >
          {noteTypes.map((nt) => (
            <option key={nt.id} value={nt.id}>
              {nt.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Primary language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs"
        >
          <option value="ko">Korean (ko)</option>
          <option value="ja">Japanese (ja)</option>
          <option value="zh-Hans">Mandarin (zh-Hans)</option>
          <option value="en">English (en)</option>
        </select>
      </div>
      <div>
        <button
          type="submit"
          data-testid="create-deck-btn"
          disabled={!name.trim()}
          className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--on-accent)] hover:opacity-90 disabled:opacity-40"
        >
          Create Deck
        </button>
      </div>
    </form>
  );
}
