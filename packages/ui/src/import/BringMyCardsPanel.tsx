import {
  compareCodeUnits,
  decodeUtf8,
  isLanguageFeatureActive,
  normalizeLanguage,
  type CollectionState,
  type Deck,
  type NoteType,
  type SourceColumnMapping,
} from '@flash/core';
import { parseDelimitedTable } from '@flash/core/csv';
import type { DetectedImport } from '@flash/core/import-detect';
import {
  guessDeckSetup,
  looksLikeHeaderRow,
  previewMappedRows,
  resolveSourceColumnMap,
  toSourceColumnMap,
  type ColumnTarget,
  type GridQuotes,
} from '@flash/core/import-mapping';
import type { GooglePickedFile } from '@flash/platform';
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type SyntheticEvent,
} from 'react';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { describeImportError } from '../components/describeImportError.ts';
import {
  FIRST_SHEET_ONLY_NOTICE,
  gridToCsv,
  readXlsxSheets,
  type XlsxSheet,
} from '../sources/cloudFileImport.ts';
import {
  linkedFilesTotals,
  readFirstFilledSheetTab,
  sheetTabNames,
  sheetTabsNotice,
  workbookSheetsNotice,
} from '../sources/sheetTabs.ts';
import { TabsNotice } from '../sources/TabsNotice.tsx';
import { useApp } from '../state/AppContext.tsx';
import { useLibraryActions } from '../state/libraryActions.ts';
import { useActiveLanguages } from '../state/useActiveLanguages.ts';
import type { PendingAnkiFile } from './AnkiImportPanel.tsx';
import { BRING_MY_CARDS_PANEL_HEIGHT } from './bring-my-cards-layout.ts';
import { ColumnMappingView, useColumnMapping } from './ColumnMapping.tsx';
import {
  assertCanAddDecks,
  importCsvIntoDeck,
  importFlashpkgBytes,
  type LibraryImportContext,
} from './libraryImports.ts';

const LazyAnkiImportPanel = lazyWithRetry(() => import('./AnkiImportPanel.tsx'));

/** Same cap as the largest importer accepts (Anki packages, §13). */
const MAX_IMPORT_BYTES = 300 * 1024 * 1024;
const GOOGLE_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const DEFAULT_NOTE_TYPE_ID = 'preset:vocab-ko';

const LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'ko', label: 'Korean (ko)' },
  { code: 'ja', label: 'Japanese (ja)' },
  { code: 'zh-Hans', label: 'Mandarin (zh-Hans)' },
  { code: 'en', label: 'English (en)' },
];

type CsvDetection = Extract<DetectedImport, { kind: 'csv' }>;

/** Where a table came from: a CSV/TSV file, an Excel workbook, or rows pasted in the text box. */
type TableSource = 'file' | 'xlsx' | 'pasted';

type Route =
  | { kind: 'input'; message: string; tone: 'muted' | 'error' }
  | { kind: 'reading'; name: string }
  // One `file` object per detection: the Anki panel imports it once (its bytes move to a Worker).
  | { kind: 'anki'; name: string; file: PendingAnkiFile }
  | { kind: 'flashpkg'; name: string; phase: 'importing' | 'done' | 'error'; message: string }
  | {
      kind: 'csv';
      name: string;
      text: string;
      detected: CsvDetection;
      source: TableSource;
      /** A workbook read by a reader that gives only its first sheet (the desktop shell's). */
      firstSheetOnly?: true;
    }
  // An Excel workbook with several sheets: each becomes its own deck, mapped one at a time.
  | { kind: 'workbook'; name: string; sheets: WorkbookTable[] }
  | { kind: 'google-sheets'; spreadsheetId: string; url: string };

/** One sheet of a workbook, as the CSV route reads it. */
interface WorkbookTable {
  sheet: string;
  text: string;
  detected: CsvDetection;
  firstSheetOnly?: true;
}

/** A sheet as a CSV table, or `undefined` when its first row is blank (nothing to map). */
function workbookTable(sheet: XlsxSheet): WorkbookTable | undefined {
  const headers = (sheet.rows[0] ?? []).map((h) => h.trim());
  if (headers.every((h) => h === '')) return undefined;
  return {
    sheet: sheet.name,
    text: gridToCsv(sheet.rows),
    detected: { kind: 'csv', dialect: 'generic', delimiter: ',', headers },
    ...(sheet.firstSheetOnly ? { firstSheetOnly: true as const } : {}),
  };
}

const INITIAL_ROUTE: Route = { kind: 'input', message: '', tone: 'muted' };

function useImportContext(): LibraryImportContext {
  const { platform, state, entitlement, getEventFactory, emitEvents } = useApp();
  return { platform, state, entitlement, getEventFactory, emitEvents };
}

/** `cards.csv` -> `cards` (the CSV route's suggested deck name). */
function baseName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  return base.trim() || 'Imported Deck';
}

const BUTTON =
  'rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold text-[var(--fg)] hover:opacity-90 disabled:opacity-40';
const PRIMARY_BUTTON =
  'rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] hover:opacity-90 disabled:opacity-40';
const FIELD =
  'min-w-0 max-w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs';

function toneClass(error: boolean): string {
  return error ? 'text-rose-700 dark:text-rose-300' : 'text-[var(--muted)]';
}

/** Name order, then id, the same order the Library lists decks in. */
function byNameThenId(a: { name: string; id: string }, b: { name: string; id: string }): number {
  return compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id);
}

/** Lets a route tell the panel it is importing, so "Start over" cannot interrupt it. */
type BusyReporter = (busy: boolean) => void;

function useReportBusy(busy: boolean, onBusyChange: BusyReporter): void {
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
}

// ---------------------------------------------------------------------------------------------
// Input: drop zone, file picker, Sheets link
// ---------------------------------------------------------------------------------------------

interface InputViewProps {
  busyName: string | null;
  message: string;
  error: boolean;
  onFile: (name: string, bytes: Uint8Array) => void;
  onTooLarge: (name: string) => void;
  /** The chosen or dropped file could not be read (it moved, or lost permission). */
  onReadError: (err: unknown) => void;
  onLink: (text: string) => void;
}

function InputView({
  busyName,
  message,
  error,
  onFile,
  onTooLarge,
  onReadError,
  onLink,
}: Readonly<InputViewProps>) {
  const { platform } = useApp();
  const [link, setLink] = useState('');
  const [dragging, setDragging] = useState(false);
  const busy = busyName !== null;

  const handlePick = async () => {
    // The limit is checked before the file is read, so a huge file never reaches memory.
    const picked = await platform.files
      .pickFile({ maxBytes: MAX_IMPORT_BYTES })
      .catch((err: unknown) => void onReadError(err));
    if (!picked) return;
    if (picked.tooLarge) onTooLarge(picked.name);
    else onFile(picked.name, picked.bytes);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (!file || busy) return;
    if (file.size > MAX_IMPORT_BYTES) {
      onTooLarge(file.name);
      return;
    }
    file.arrayBuffer().then((buf) => onFile(file.name, new Uint8Array(buf)), onReadError);
  };

  const handleSubmit = (e: SyntheticEvent) => {
    e.preventDefault();
    onLink(link);
  };

  const status = busyName === null ? message : `Reading "${busyName}"…`;
  return (
    <div className="flex flex-col gap-3">
      <div
        data-testid="bring-drop-zone"
        data-dragging={dragging}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed p-3 text-center text-xs ${dragging ? 'border-[var(--accent)] bg-[var(--surface-2)]' : 'border-[var(--border)]'}`}
      >
        <p className="font-medium">Drop a file here, or</p>
        <button
          type="button"
          data-testid="bring-pick-file-btn"
          disabled={busy}
          onClick={() => void handlePick()}
          className={BUTTON}
        >
          Choose a file…
        </button>
        <p className="text-[11px] break-words text-[var(--muted)]">
          Anki .apkg, .flashpkg, Excel .xlsx, or CSV/TSV (Flashcards Deluxe exports too)
        </p>
      </div>
      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1 text-xs">
          <span>Or paste a Google Sheets link, or rows copied from a spreadsheet</span>
          {/* A textarea, so pasted rows keep their line breaks. Ctrl/⌘+Enter submits. */}
          <textarea
            rows={2}
            data-testid="bring-link-input"
            value={link}
            disabled={busy}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSubmit(e);
            }}
            placeholder={'https://docs.google.com/spreadsheets/d/…\nor: word ⇥ meaning ⇥ example'}
            className={`w-full resize-none ${FIELD}`}
          />
        </label>
        <button
          type="submit"
          data-testid="bring-link-submit"
          disabled={busy || link.trim() === ''}
          className={BUTTON}
        >
          Use this
        </button>
      </form>
      <output
        aria-live="polite"
        data-testid="bring-status"
        className={`block min-h-[4.5rem] text-xs break-words whitespace-pre-line ${toneClass(error)}`}
      >
        {status}
      </output>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// CSV / TSV / Excel / pasted rows: pick the target deck, map the columns, then import
// ---------------------------------------------------------------------------------------------

function csvLabel(detected: CsvDetection, source: TableSource, sheetName?: string): string {
  if (source === 'xlsx') return sheetName ? `Excel sheet “${sheetName}”` : 'Excel workbook';
  if (source === 'pasted') return 'Pasted rows';
  const kind =
    detected.dialect === 'flashcards-deluxe' ? 'Flashcards Deluxe file' : 'CSV/TSV table';
  const delimiter = detected.delimiter === '\t' ? 'tab-separated' : 'comma-separated';
  return `${kind} (${delimiter})`;
}

function rowCountText(grid: readonly (readonly string[])[], hasHeaderRow: boolean): string {
  const rows = Math.max(0, grid.length - (hasHeaderRow ? 1 : 0));
  return `${rows} ${rows === 1 ? 'row' : 'rows'}`;
}

/** The note type a new deck starts with: the guess when this collection has it. */
function initialNoteTypeId(state: CollectionState, guessed: string): string {
  if (state.noteTypes.has(guessed)) return guessed;
  if (state.noteTypes.has(DEFAULT_NOTE_TYPE_ID)) return DEFAULT_NOTE_TYPE_ID;
  return [...state.noteTypes.keys()][0] ?? '';
}

interface NewDeckFieldsProps {
  deckName?: string;
  noteTypeId: string;
  language: string;
  disabled: boolean;
  onDeckName?: (v: string) => void;
  onNoteType: (v: string) => void;
  onLanguage: (v: string) => void;
}

function NewDeckFields(props: Readonly<NewDeckFieldsProps>) {
  const { state } = useApp();
  const noteTypes = [...state.noteTypes.values()].toSorted(byNameThenId);
  const { onDeckName } = props;
  return (
    <>
      {onDeckName && (
        <label className="flex min-w-0 flex-col gap-1">
          <span>Deck name</span>
          <input
            type="text"
            data-testid="bring-csv-deck-name"
            value={props.deckName ?? ''}
            disabled={props.disabled}
            onChange={(e) => onDeckName(e.target.value)}
            className={FIELD}
          />
        </label>
      )}
      <div className="flex min-w-0 flex-wrap gap-2">
        <label className="flex min-w-0 flex-1 basis-32 flex-col gap-1">
          <span>Note type</span>
          <select
            data-testid="bring-csv-note-type"
            value={props.noteTypeId}
            disabled={props.disabled}
            onChange={(e) => props.onNoteType(e.target.value)}
            className={FIELD}
          >
            {noteTypes.map((nt) => (
              <option key={nt.id} value={nt.id}>
                {nt.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-1 basis-32 flex-col gap-1">
          <span>Language</span>
          <select
            data-testid="bring-csv-language"
            value={props.language}
            disabled={props.disabled}
            onChange={(e) => props.onLanguage(e.target.value)}
            className={FIELD}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}

type ImportPhase = 'idle' | 'importing' | 'done' | 'error';

interface MappedTableImportProps {
  grid: readonly (readonly string[])[];
  /** The CSV quotes behind `grid`, so the preview matches the import (C17). */
  quotes: GridQuotes;
  /** The rows came from the text box, not a file. */
  pasted: boolean;
  noteType: NoteType;
  phase: ImportPhase;
  message: string;
  onImport: (columns: ColumnTarget[], hasHeaderRow: boolean, ankiRuby: boolean) => void;
  /** Japanese is in use or chosen for the new deck (UX #2): offer the Anki furigana switch. */
  showAnkiRuby: boolean;
}

/** The mapping, the furigana switch and the Import button for one note type (keyed by it). */
function MappedTableImport({
  grid,
  quotes,
  pasted,
  noteType,
  phase,
  message,
  onImport,
  showAnkiRuby,
}: Readonly<MappedTableImportProps>) {
  const mapping = useColumnMapping(grid, noteType, { pasted });
  const [ankiRuby, setAnkiRuby] = useState(false);
  const locked = phase === 'importing' || phase === 'done';
  const empty =
    previewMappedRows(grid, mapping.targets, noteType, {
      hasHeaderRow: mapping.hasHeaderRow,
      limit: 1,
      quotes,
    }).length === 0;
  return (
    <>
      <p data-testid="bring-csv-rows" className="text-[11px] text-[var(--muted)]">
        {rowCountText(grid, mapping.hasHeaderRow)}
      </p>
      <ColumnMappingView
        grid={grid}
        quotes={quotes}
        noteType={noteType}
        mapping={mapping}
        disabled={locked}
      />
      {showAnkiRuby && (
        <label
          className="flex min-w-0 items-center gap-1.5"
          title="Anki exports put a space before each furigana base, e.g. 私は 日本語[にほんご]"
        >
          <input
            type="checkbox"
            data-testid="bring-csv-anki-ruby"
            checked={ankiRuby}
            disabled={locked}
            onChange={(e) => setAnkiRuby(e.target.checked)}
          />
          <span className="min-w-0 break-words">Anki furigana</span>
        </label>
      )}
      <div>
        <button
          type="button"
          data-testid="bring-csv-import-btn"
          disabled={locked || mapping.blocked || empty}
          onClick={() => onImport(mapping.targets, mapping.hasHeaderRow, showAnkiRuby && ankiRuby)}
          className={PRIMARY_BUTTON}
        >
          Import
        </button>
      </div>
      <output
        aria-live="polite"
        data-testid="bring-csv-status"
        data-phase={phase}
        className={`block min-h-[2.5rem] break-words whitespace-pre-line ${toneClass(phase === 'error')}`}
      >
        {message}
      </output>
    </>
  );
}

interface CsvRouteProps {
  name: string;
  text: string;
  detected: CsvDetection;
  source: TableSource;
  onBusyChange: BusyReporter;
  /** One sheet of a workbook: named in the label, and its new deck is "<file> – <sheet>". */
  sheetName?: string;
  /** Replaces the detected-format label (a workbook of which only the first sheet was read). */
  label?: string;
}

function CsvRoute({
  name,
  text,
  detected,
  source,
  onBusyChange,
  sheetName,
  label,
}: Readonly<CsvRouteProps>) {
  const { state } = useApp();
  const { createDeck } = useLibraryActions();
  const ctx = useImportContext();
  const { grid, quotes } = useMemo(() => {
    const parsed = parseDelimitedTable(text, { delimiter: detected.delimiter });
    const quotes: GridQuotes = {
      quoted: [parsed.firstQuoted, ...parsed.quoted],
      firstRow: parsed.firstRow,
    };
    return { grid: [parsed.headers, ...parsed.rows], quotes };
  }, [text, detected.delimiter]);
  const setup = useMemo(() => guessDeckSetup(grid), [grid]);
  const decks = [...state.decks.values()].filter((d) => !d.archived).toSorted(byNameThenId);
  const [target, setTarget] = useState('new');
  const defaultDeckName = sheetName ? `${baseName(name)} – ${sheetName}` : baseName(name);
  const [deckName, setDeckName] = useState(defaultDeckName);
  const [noteTypeId, setNoteTypeId] = useState(() => initialNoteTypeId(state, setup.noteTypeId));
  const [language, setLanguage] = useState(setup.language);
  const activeLanguages = useActiveLanguages();
  const showAnkiRuby =
    activeLanguages.hasFeature('ruby') ||
    (target === 'new' && isLanguageFeatureActive([normalizeLanguage(language)], 'ruby'));
  const [phase, setPhase] = useState<ImportPhase>('idle');
  const [message, setMessage] = useState('');
  const locked = phase === 'importing' || phase === 'done';
  useReportBusy(phase === 'importing', onBusyChange);

  const handleImport = async (
    columns: ColumnTarget[],
    hasHeaderRow: boolean,
    ankiRuby: boolean,
  ) => {
    setPhase('importing');
    setMessage('Importing…');
    try {
      let deckId = target;
      if (target === 'new') {
        assertCanAddDecks(ctx, 1);
        deckId = createDeck(deckName.trim() || defaultDeckName, noteTypeId, language);
      }
      const outcome = await importCsvIntoDeck(ctx, text, deckId, {
        ankiRuby,
        columns,
        hasHeaderRow,
        delimiter: detected.delimiter,
      });
      setPhase('done');
      setMessage(outcome.message);
    } catch (err) {
      setPhase('error');
      setMessage(describeImportError(err));
    }
  };

  const deckNoteTypeId =
    target === 'new' ? noteTypeId : (state.decks.get(target)?.note_type_id ?? '');
  const noteType = state.noteTypes.get(deckNoteTypeId);
  return (
    <div data-testid="bring-csv-form" className="flex flex-col gap-2 text-xs">
      <p className="break-words font-semibold">{label ?? csvLabel(detected, source, sheetName)}</p>
      <label className="flex min-w-0 flex-col gap-1">
        <span>Import into</span>
        <select
          data-testid="bring-csv-target"
          value={target}
          disabled={locked}
          onChange={(e) => setTarget(e.target.value)}
          className={FIELD}
        >
          <option value="new">A new deck</option>
          {decks.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      {target === 'new' && (
        <NewDeckFields
          deckName={deckName}
          noteTypeId={noteTypeId}
          language={language}
          disabled={locked}
          onDeckName={setDeckName}
          onNoteType={setNoteTypeId}
          onLanguage={setLanguage}
        />
      )}
      {noteType ? (
        <MappedTableImport
          key={noteType.id}
          grid={grid}
          quotes={quotes}
          pasted={source === 'pasted'}
          noteType={noteType}
          phase={phase}
          message={message}
          showAnkiRuby={showAnkiRuby}
          onImport={(c, h, r) => void handleImport(c, h, r)}
        />
      ) : (
        <p className={toneClass(true)}>Choose a note type for the new deck.</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Google Sheets: read the Sheet, map its columns, then link it as a source (Picker or a link)
// ---------------------------------------------------------------------------------------------

interface SheetsRouteProps {
  spreadsheetId: string;
  url: string;
  onBusyChange: BusyReporter;
}

/**
 * Whether Google is connected, and `recheck` to read it again. It is read on mount, after a sign-in
 * (`recheck`) and whenever the window gets focus back, since a native or popup sign-in finishes
 * outside this panel and Auth has no change event.
 */
function useGoogleConnected(): { connected: boolean | null; recheck: () => Promise<void> } {
  const { platform } = useApp();
  const [connected, setConnected] = useState<boolean | null>(null);
  const mountedRef = useRef(true);
  const recheck = useCallback(async () => {
    if (!platform.googleOAuthConfigured) return;
    const value = await platform
      .getGoogleAuth()
      .then((auth) => auth.isConnected())
      .catch(() => false);
    if (mountedRef.current) setConnected(value);
  }, [platform]);
  useEffect(() => {
    mountedRef.current = true;
    void recheck();
    const onFocus = () => void recheck();
    globalThis.addEventListener?.('focus', onFocus);
    return () => {
      mountedRef.current = false;
      globalThis.removeEventListener?.('focus', onFocus);
    };
  }, [recheck]);
  return { connected, recheck };
}

const PICKER_HINT =
  'If Google says the file is not found, use "Choose it with Google Picker": Google only lets this app open Sheets you pick there.';

type SheetsPhase = 'idle' | 'reading' | 'mapping' | 'working' | 'done' | 'error';

interface ReadSheet {
  file: GooglePickedFile;
  grid: string[][];
  title: string;
  /** Its tab names, when the client lists them. */
  tabs?: string[];
}

/** The deck this Sheet is already linked to, if any (its note type then can't change). */
function linkedSheetDeck(state: CollectionState, fileId: string): Deck | undefined {
  for (const deck of state.decks.values()) {
    if (deck.source?.kind === 'google_sheets' && deck.source.external_id === fileId) return deck;
  }
  return undefined;
}

interface SheetMappingProps {
  sheet: ReadSheet;
  noteType: NoteType;
  existingDeck: Deck | undefined;
  disabled: boolean;
  onLink: (columnMap: SourceColumnMapping[]) => void;
}

/** The mapping and the Link button for one note type (keyed by it). Headers are required. */
function SheetMapping({
  sheet,
  noteType,
  existingDeck,
  disabled,
  onLink,
}: Readonly<SheetMappingProps>) {
  const saved = useMemo(
    () =>
      existingDeck?.source?.column_map
        ? resolveSourceColumnMap(sheet.grid[0] ?? [], existingDeck.source.column_map, noteType)
        : undefined,
    [sheet.grid, existingDeck, noteType],
  );
  const mapping = useColumnMapping(sheet.grid, noteType, {
    forceHeaderRow: true,
    ...(saved ? { saved } : {}),
  });
  const headerLooksLikeData = !looksLikeHeaderRow(sheet.grid, noteType);
  return (
    <>
      {headerLooksLikeData && (
        <p className="text-[11px] text-[var(--muted)]">
          The first row is read as column names (Card IDs are written under them). If it holds a
          card, add a row of names above it in the Sheet.
        </p>
      )}
      <ColumnMappingView
        grid={sheet.grid}
        noteType={noteType}
        mapping={mapping}
        disabled={disabled}
        headerRowFixed
      />
      <div>
        <button
          type="button"
          data-testid="bring-sheets-link-btn"
          disabled={disabled || mapping.blocked}
          onClick={() => onLink(toSourceColumnMap(sheet.grid[0] ?? [], mapping.targets))}
          className={PRIMARY_BUTTON}
        >
          Link this Sheet
        </button>
      </div>
    </>
  );
}

function SheetsRoute({ spreadsheetId, url, onBusyChange }: Readonly<SheetsRouteProps>) {
  const { platform, state, getState, getEventFactory, emitEvents } = useApp();
  const ctx = useImportContext();
  const { connected, recheck } = useGoogleConnected();
  const [phase, setPhase] = useState<SheetsPhase>('idle');
  const [message, setMessage] = useState('');
  const [sheet, setSheet] = useState<ReadSheet | null>(null);
  const [noteTypeId, setNoteTypeId] = useState('');
  const [language, setLanguage] = useState('ko');
  const configured = platform.googleOAuthConfigured;
  const busy = phase === 'reading' || phase === 'working';
  useReportBusy(busy, onBusyChange);

  // The live collection: a link pulls tab after tab while sync may replace the state.
  const runCtx = () => ({ platform, getState, getEventFactory, emitEvents });

  const readSheet = async (file: GooglePickedFile, fromPicker: boolean) => {
    setPhase('reading');
    setMessage('Reading the Sheet…');
    try {
      const client = await platform.getGoogleSourcesClient();
      // The first tab with cards is the one mapped here; each other tab is its own deck.
      const read = await readFirstFilledSheetTab(client, file.id);
      const setup = guessDeckSetup(read.values, { hasHeaderRow: true });
      setNoteTypeId(initialNoteTypeId(state, setup.noteTypeId));
      setLanguage(setup.language);
      const tabs = sheetTabNames(read);
      setSheet({
        file,
        grid: read.values,
        title: read.title || file.name,
        ...(tabs ? { tabs } : {}),
      });
      setPhase('mapping');
      setMessage('');
    } catch (err) {
      setPhase('error');
      setMessage(`${describeImportError(err)}\n${fromPicker ? '' : PICKER_HINT}`.trim());
    }
  };

  const linkFiles = async (
    files: readonly GooglePickedFile[],
    columnMap?: SourceColumnMapping[],
  ) => {
    setPhase('working');
    setMessage('Linking the Sheet…');
    try {
      const isNew = files.some(
        (f) => f.mimeType === GOOGLE_SHEET_MIME && !linkedSheetDeck(state, f.id),
      );
      assertCanAddDecks(ctx, isNew ? 1 : 0);
      const { linkPickedGoogleFiles } = await import('../sources/sourceRunner.ts');
      const summary = await linkPickedGoogleFiles(files, runCtx(), {
        ...(noteTypeId ? { defaultNoteTypeId: noteTypeId, defaultLanguage: language } : {}),
        ...(columnMap ? { columnMap } : {}),
      });
      if (summary.errors.length > 0) {
        setPhase('error');
        setMessage(`${summary.errors.join('\n')}\n${PICKER_HINT}`.trim());
        return;
      }
      setPhase('done');
      // What the decks now hold, not what this pull changed (notes synced in already count).
      const totals = linkedFilesTotals(
        getState(),
        files.map((f) => f.id),
      );
      const notes = Math.max(totals.notes, summary.importedNotes);
      const inDecks = totals.decks > 1 ? ` in ${totals.decks} decks` : '';
      setMessage(
        `Linked ${files.length} Google file(s): ${notes} note(s)${inDecks}. It stays linked: Settings › Linked files refreshes it (with Advanced features on).`,
      );
    } catch (err) {
      setPhase('error');
      setMessage(describeImportError(err));
    }
  };

  const runPicker = async () => {
    try {
      const files = await (await platform.getGooglePicker()).pickSheetsAndDocs();
      if (files.length === 0) return;
      const [only] = files;
      // One Sheet gets the mapping step; several files (or Docs) link as before.
      if (files.length === 1 && only?.mimeType === GOOGLE_SHEET_MIME) {
        await readSheet(only, true);
      } else {
        await linkFiles(files);
      }
    } catch (err) {
      setPhase('error');
      setMessage(describeImportError(err));
    }
  };

  const signIn = async () => {
    try {
      await (await platform.getGoogleAuth()).signIn({ intent: 'sources' });
      await recheck();
    } catch (err) {
      setPhase('error');
      setMessage(describeImportError(err));
    }
  };

  const linkedFile: GooglePickedFile = {
    id: spreadsheetId,
    name: 'Google Sheet',
    mimeType: GOOGLE_SHEET_MIME,
    url,
  };
  const existingDeck = sheet ? linkedSheetDeck(state, sheet.file.id) : undefined;
  const noteType = state.noteTypes.get(existingDeck?.note_type_id ?? noteTypeId);
  const mapped = sheet !== null && (phase === 'mapping' || phase === 'working' || phase === 'done');
  const canStart = connected === true && !busy && phase !== 'done';

  return (
    <div className="flex flex-col gap-2 text-xs" data-testid="bring-sheets">
      <p className="break-all">
        <span className="font-semibold">Google Sheets link</span>: {sheet?.file.url ?? url}
      </p>
      {configured && <TabsNotice text={sheetTabsNotice(sheet?.tabs)} />}
      {!configured && (
        <p className="text-[var(--muted)]">
          Google sign-in isn’t set up in this build, so Sheets can’t be linked here. Download the
          Sheet as CSV and choose that file instead.
        </p>
      )}
      {configured && !mapped && (
        <div className="flex flex-wrap gap-2">
          {connected === false && (
            <button
              type="button"
              data-testid="bring-sheets-connect-btn"
              onClick={() => void signIn()}
              className={PRIMARY_BUTTON}
            >
              Connect Google
            </button>
          )}
          <button
            type="button"
            data-testid="bring-sheets-read-btn"
            disabled={!canStart}
            onClick={() => void readSheet(linkedFile, false)}
            className={PRIMARY_BUTTON}
          >
            Read the Sheet
          </button>
          <button
            type="button"
            data-testid="bring-sheets-picker-btn"
            disabled={!canStart}
            onClick={() => void runPicker()}
            className={BUTTON}
          >
            Choose it with Google Picker
          </button>
        </div>
      )}
      {mapped && sheet && (
        <>
          <p className="break-words">
            <span className="font-semibold">{sheet.title}</span>: {rowCountText(sheet.grid, true)}
          </p>
          {existingDeck ? (
            <p className="text-[11px] text-[var(--muted)]">
              Already linked to the deck “{existingDeck.name}”. Linking again updates it with this
              mapping.
            </p>
          ) : (
            <NewDeckFields
              noteTypeId={noteTypeId}
              language={language}
              disabled={phase !== 'mapping'}
              onNoteType={setNoteTypeId}
              onLanguage={setLanguage}
            />
          )}
          {noteType ? (
            <SheetMapping
              key={noteType.id}
              sheet={sheet}
              noteType={noteType}
              existingDeck={existingDeck}
              disabled={phase !== 'mapping'}
              onLink={(columnMap) => void linkFiles([sheet.file], columnMap)}
            />
          ) : (
            <p className={toneClass(true)}>Choose a note type for the new deck.</p>
          )}
        </>
      )}
      <output
        aria-live="polite"
        data-testid="bring-sheets-status"
        data-phase={phase}
        className={`block min-h-[2.5rem] break-words whitespace-pre-line ${toneClass(phase === 'error')}`}
      >
        {message}
      </output>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------------------------

const DETECTED_LABEL: Record<Exclude<Route['kind'], 'input' | 'reading'>, string> = {
  anki: 'Anki package',
  flashpkg: '.flashpkg package',
  csv: 'Table',
  workbook: 'Excel workbook',
  'google-sheets': 'Google Sheet',
};

interface WorkbookRouteProps {
  name: string;
  sheets: readonly WorkbookTable[];
  onBusyChange: BusyReporter;
}

/** A workbook with several sheets: each sheet is mapped and imported as its own deck, in turn. */
function WorkbookRoute({ name, sheets, onBusyChange }: Readonly<WorkbookRouteProps>) {
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const report = useCallback(
    (value: boolean) => {
      setBusy(value);
      onBusyChange(value);
    },
    [onBusyChange],
  );
  const sheet = sheets[index];
  const nextSheet = sheets[index + 1];
  if (!sheet) return null;
  return (
    <div className="flex flex-col gap-2 text-xs">
      <TabsNotice text={workbookSheetsNotice(sheets.map((s) => s.sheet))} />
      <p data-testid="bring-xlsx-step" className="font-semibold">
        Sheet {index + 1} of {sheets.length}
      </p>
      <CsvRoute
        key={index}
        name={name}
        text={sheet.text}
        detected={sheet.detected}
        source="xlsx"
        sheetName={sheet.sheet}
        onBusyChange={report}
      />
      {nextSheet && (
        <div>
          <button
            type="button"
            data-testid="bring-xlsx-next-btn"
            disabled={busy}
            onClick={() => setIndex(index + 1)}
            className={BUTTON}
          >
            Next sheet: {nextSheet.sheet}
          </button>
        </div>
      )}
    </div>
  );
}

/** The panel's subtitle once a format was detected, or `undefined` before that. */
function detectedLabel(route: Route): string | undefined {
  if (route.kind === 'input' || route.kind === 'reading') return undefined;
  const label = DETECTED_LABEL[route.kind];
  return route.kind === 'google-sheets' ? label : `${label}: ${route.name}`;
}

interface RouteBodyProps {
  route: Route;
  onBusyChange: BusyReporter;
}

function RouteBody({ route, onBusyChange }: Readonly<RouteBodyProps>) {
  if (route.kind === 'anki') {
    return (
      <Suspense fallback={<p className="text-xs text-[var(--muted)]">Loading Anki import…</p>}>
        <LazyAnkiImportPanel embedded pendingFile={route.file} onBusyChange={onBusyChange} />
      </Suspense>
    );
  }
  if (route.kind === 'csv') {
    const csv = (
      <CsvRoute
        name={route.name}
        text={route.text}
        detected={route.detected}
        source={route.source}
        onBusyChange={onBusyChange}
        {...(route.firstSheetOnly ? { label: 'Excel workbook (first sheet)' } : {})}
      />
    );
    if (!route.firstSheetOnly) return csv;
    return (
      <div className="flex flex-col gap-2 text-xs">
        <TabsNotice text={FIRST_SHEET_ONLY_NOTICE} />
        {csv}
      </div>
    );
  }
  if (route.kind === 'workbook') {
    return <WorkbookRoute name={route.name} sheets={route.sheets} onBusyChange={onBusyChange} />;
  }
  if (route.kind === 'google-sheets') {
    return (
      <SheetsRoute
        spreadsheetId={route.spreadsheetId}
        url={route.url}
        onBusyChange={onBusyChange}
      />
    );
  }
  if (route.kind === 'flashpkg') {
    return (
      <output
        aria-live="polite"
        data-testid="bring-flashpkg-status"
        data-phase={route.phase}
        className={`block text-xs break-words whitespace-pre-line ${toneClass(route.phase === 'error')}`}
      >
        {route.message}
      </output>
    );
  }
  return null;
}

/**
 * Phase 14 guided import: one place to drop or pick a file or paste a Google Sheets link. The
 * format is detected from the content (`@flash/core/import-detect`, never the extension alone)
 * and handed to the existing importer: the Anki panel, the CSV/TSV importer, the `.flashpkg`
 * importer, or the linked Google Sheets source. Lazily loaded; every message is plain text.
 */
interface BringMyCardsPanelProps {
  /** Drop the panel's own border and fixed height when nested inside ImportExportPanel. */
  embedded?: boolean;
}

function BringMyCardsPanel({ embedded = false }: Readonly<BringMyCardsPanelProps> = {}) {
  const ctx = useImportContext();
  const { platform } = ctx;
  const [route, setRoute] = useState<Route>(INITIAL_ROUTE);
  // An Anki, CSV or Sheets route that is still importing (the .flashpkg route reports its phase).
  const [routeBusy, setRouteBusy] = useState(false);

  const fail = (message: string) => setRoute({ kind: 'input', message, tone: 'error' });

  const runFlashpkg = async (name: string, bytes: Uint8Array) => {
    setRoute({ kind: 'flashpkg', name, phase: 'importing', message: 'Importing the package…' });
    try {
      const message = await importFlashpkgBytes(ctx, bytes);
      setRoute({ kind: 'flashpkg', name, phase: 'done', message });
    } catch (err) {
      setRoute({ kind: 'flashpkg', name, phase: 'error', message: describeImportError(err) });
    }
  };

  /**
   * Reads every sheet of a workbook (lazy Excel reader): each sheet with a first row becomes its
   * own deck, mapped like a CSV file.
   */
  const runXlsx = async (name: string, bytes: Uint8Array) => {
    const sheets = (await readXlsxSheets(platform, name, bytes))
      .map(workbookTable)
      .filter((t): t is WorkbookTable => t !== undefined);
    const [only] = sheets;
    if (!only) {
      fail(`"${name}" has nothing in the first row of any sheet.`);
      return;
    }
    if (sheets.length > 1) {
      setRoute({ kind: 'workbook', name, sheets });
      return;
    }
    setRoute({
      kind: 'csv',
      name,
      text: only.text,
      detected: only.detected,
      source: 'xlsx',
      ...(only.firstSheetOnly ? { firstSheetOnly: true } : {}),
    });
  };

  const routeDetected = async (detected: DetectedImport, name: string, bytes: Uint8Array) => {
    if (detected.kind === 'anki') setRoute({ kind: 'anki', name, file: { name, bytes } });
    else if (detected.kind === 'flashpkg') await runFlashpkg(name, bytes);
    else if (detected.kind === 'xlsx') await runXlsx(name, bytes);
    else if (detected.kind === 'csv')
      setRoute({ kind: 'csv', name, text: decodeUtf8(bytes), detected, source: 'file' });
    else if (detected.kind === 'unsupported') fail(detected.message);
  };

  const handleFile = async (name: string, bytes: Uint8Array) => {
    if (bytes.byteLength > MAX_IMPORT_BYTES) {
      fail(`"${name}" is too large to import here (the limit is 300 MB).`);
      return;
    }
    setRoute({ kind: 'reading', name });
    try {
      const { detectImportFile } = await import('@flash/core/import-detect');
      await routeDetected(detectImportFile(bytes, name), name, bytes);
    } catch (err) {
      fail(describeImportError(err));
    }
  };

  const handleLink = async (text: string) => {
    const { detectImportText } = await import('@flash/core/import-detect');
    const detected = detectImportText(text);
    if (detected.kind === 'google-sheets') {
      setRoute({ kind: 'google-sheets', spreadsheetId: detected.spreadsheetId, url: detected.url });
    } else if (detected.kind === 'csv') {
      setRoute({ kind: 'csv', name: 'Pasted rows', text, detected, source: 'pasted' });
    } else if (detected.kind === 'unsupported') {
      fail(detected.message);
    } else {
      fail(
        'Paste a Google Sheets link or rows here. To import a file, drop it above or choose it.',
      );
    }
  };

  const detected = detectedLabel(route);
  const routed = detected !== undefined;
  const importing = routeBusy || (route.kind === 'flashpkg' && route.phase === 'importing');
  const startOver = () => {
    setRouteBusy(false);
    setRoute(INITIAL_ROUTE);
  };
  const frame = embedded
    ? 'flex h-full min-h-0 flex-col gap-3'
    : `flex flex-col gap-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 ${BRING_MY_CARDS_PANEL_HEIGHT}`;
  return (
    <section data-testid="bring-my-cards-panel" aria-label="Bring my cards" className={frame}>
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-sm font-semibold">Bring my cards</h2>
          <p className="text-xs break-words text-[var(--muted)]">
            {detected ??
              'Import from Anki, Flashcards Deluxe, a .flashpkg backup, Excel, CSV or Google Sheets. The format is detected for you.'}
          </p>
        </div>
        {routed && (
          <button
            type="button"
            data-testid="bring-start-over-btn"
            disabled={importing}
            onClick={startOver}
            className={BUTTON}
          >
            Start over
          </button>
        )}
      </div>
      <div
        data-testid="bring-route"
        data-kind={route.kind}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {routed ? (
          <RouteBody route={route} onBusyChange={setRouteBusy} />
        ) : (
          <InputView
            busyName={route.kind === 'reading' ? route.name : null}
            message={route.kind === 'input' ? route.message : ''}
            error={route.kind === 'input' && route.tone === 'error'}
            onFile={(n, b) => void handleFile(n, b)}
            onTooLarge={(n) => fail(`"${n}" is too large to import here (the limit is 300 MB).`)}
            onReadError={(err) => fail(`Could not read that file: ${describeImportError(err)}`)}
            onLink={(t) => void handleLink(t)}
          />
        )}
      </div>
    </section>
  );
}

export default BringMyCardsPanel;
