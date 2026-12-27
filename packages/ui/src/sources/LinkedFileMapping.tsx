import type { Deck, NoteType, SourceColumnMapping } from '@flash/core';
import {
  guessDeckSetup,
  looksLikeHeaderRow,
  resolveSourceColumnMap,
  toSourceColumnMap,
} from '@flash/core/import-mapping';
import { useMemo, useState, type ReactNode } from 'react';
import { ColumnMappingView, useColumnMapping } from '../import/ColumnMapping.tsx';
import { useApp } from '../state/AppContext.tsx';

const LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'ko', label: 'ko' },
  { code: 'ja', label: 'ja' },
  { code: 'zh-Hans', label: 'zh' },
  { code: 'en', label: 'en' },
];

export interface LinkedFileMappingChoice {
  noteTypeId: string;
  language: string;
  columnMap: SourceColumnMapping[];
}

/**
 * "Link this file", with the reason it is disabled beside it. It sits at the top beside the cancel
 * button, so it shows as soon as the file loads: below the preview a tablet clipped it and a
 * picked Sheet was never linked (owner, 6 Dec 2026).
 */
function LinkButton({
  testIdPrefix,
  disabled,
  guard,
  onClick,
}: Readonly<{
  testIdPrefix: string;
  disabled: boolean;
  guard: string | undefined;
  onClick: () => void;
}>) {
  return (
    <>
      <button
        type="button"
        data-testid={`${testIdPrefix}-link-confirm-btn`}
        disabled={disabled || guard !== undefined}
        onClick={onClick}
        className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:opacity-90 disabled:opacity-40"
      >
        Link this file
      </button>
      {guard && (
        <p
          data-testid={`${testIdPrefix}-link-guard`}
          className="min-w-0 text-[11px] text-rose-600 dark:text-rose-400"
        >
          {guard}
        </p>
      )}
    </>
  );
}

function Mapping({
  grid,
  noteType,
  savedMap,
  disabled,
  testIdPrefix,
  renderTop,
  onLink,
}: Readonly<{
  grid: string[][];
  noteType: NoteType;
  savedMap: SourceColumnMapping[] | undefined;
  disabled: boolean;
  testIdPrefix: string;
  renderTop: (link: ReactNode) => ReactNode;
  onLink: (columnMap: SourceColumnMapping[]) => void;
}>) {
  const saved = useMemo(
    () => (savedMap ? resolveSourceColumnMap(grid[0] ?? [], savedMap, noteType) : undefined),
    [grid, savedMap, noteType],
  );
  const mapping = useColumnMapping(grid, noteType, {
    forceHeaderRow: true,
    ...(saved ? { saved } : {}),
  });
  return (
    <>
      {renderTop(
        <LinkButton
          testIdPrefix={testIdPrefix}
          disabled={disabled}
          guard={mapping.blocked ? 'Fix the column choices below first.' : undefined}
          onClick={() => onLink(toSourceColumnMap(grid[0] ?? [], mapping.targets))}
        />,
      )}
      {!looksLikeHeaderRow(grid, noteType) && (
        <p className="text-[11px] text-[var(--muted)]">
          The first row is read as column names. If it holds a card, add a row of names above it.
        </p>
      )}
      <ColumnMappingView
        grid={grid}
        noteType={noteType}
        mapping={mapping}
        disabled={disabled}
        headerRowFixed
      />
    </>
  );
}

/**
 * Column-mapping step for linking a cloud spreadsheet file (shared by Google Drive, OneDrive,
 * and Dropbox): pick the note type and language for a new deck, map each column, then link.
 * `existingDeck` is the deck the file already fills.
 */
export default function LinkedFileMapping({
  fileName,
  grid,
  existingDeck,
  busy,
  testIdPrefix,
  onLink,
  onCancel,
  cancelLabel = 'Back',
}: Readonly<{
  fileName: string;
  grid: string[][];
  existingDeck: Deck | undefined;
  busy: boolean;
  testIdPrefix: string;
  onLink: (choice: LinkedFileMappingChoice) => void;
  onCancel: () => void;
  cancelLabel?: string;
}>) {
  const { state } = useApp();
  const setup = useMemo(() => guessDeckSetup(grid, { hasHeaderRow: true }), [grid]);
  const [chosenNoteTypeId, setChosenNoteTypeId] = useState(setup.noteTypeId);
  const [language, setLanguage] = useState(setup.language);
  const noteTypes = [...state.noteTypes.values()];
  const noteTypeId = [existingDeck?.note_type_id, chosenNoteTypeId, 'preset:vocab-ko'].find(
    (id) => id && state.noteTypes.has(id),
  );
  const noteType = noteTypeId ? state.noteTypes.get(noteTypeId) : undefined;

  const renderTop = (link: ReactNode) => (
    <>
      <p className="min-w-0 truncate font-semibold">Link “{fileName}”</p>
      <div data-testid={`${testIdPrefix}-link-actions`} className="flex items-center gap-2">
        {link}
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="ml-auto shrink-0 rounded-lg border border-[var(--border)] px-2 py-1 hover:bg-[var(--surface-2)] disabled:opacity-40"
        >
          {cancelLabel}
        </button>
      </div>
      {existingDeck ? (
        <p className="text-[11px] text-[var(--muted)]">
          Already linked to the deck “{existingDeck.name}”. Linking again updates it with this
          mapping.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Linked file note type"
            value={noteTypeId ?? ''}
            disabled={busy}
            onChange={(e) => setChosenNoteTypeId(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1"
          >
            {noteTypes.map((nt) => (
              <option key={nt.id} value={nt.id}>
                {nt.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Linked file language"
            value={language}
            disabled={busy}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </>
  );

  return (
    <div
      data-testid={`${testIdPrefix}-link-mapping`}
      className="flex h-full flex-col gap-2 overflow-y-auto"
    >
      {noteType ? (
        // No key per note type: the top row (and its note type select) lives inside Mapping, and a
        // remount would drop focus; useColumnMapping already guesses again for a new note type.
        <Mapping
          grid={grid}
          noteType={noteType}
          savedMap={existingDeck?.source?.column_map}
          disabled={busy}
          testIdPrefix={testIdPrefix}
          renderTop={renderTop}
          onLink={(columnMap) => onLink({ noteTypeId: noteType.id, language, columnMap })}
        />
      ) : (
        renderTop(
          <LinkButton
            testIdPrefix={testIdPrefix}
            disabled={busy}
            guard="Choose a note type for the new deck."
            onClick={() => {}}
          />,
        )
      )}
    </div>
  );
}
