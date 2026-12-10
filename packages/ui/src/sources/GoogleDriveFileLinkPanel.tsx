import { canCreateOrImportDeck } from '@flash/core/license';
import type { PendingXlsxReconciliation, SourcesRegistry } from '@flash/platform';
import { Suspense, useEffect, useState } from 'react';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { useApp } from '../state/AppContext.tsx';
import type { PickedDriveFile } from './googleDriveFileSource.ts';
import { linkedFileDeck } from './linkedFileDeck.ts';
import type { LinkedFileMappingChoice } from './LinkedFileMapping.tsx';
import { readFirstFilledSheetTab, sheetTabNames, sheetTabsNotice } from './sheetTabs.ts';
import type { SourceRunContext } from './sourcesRegistry.ts';
import { TabsNotice } from './TabsNotice.tsx';

const LazyLinkedFileMapping = lazyWithRetry(() => import('./LinkedFileMapping.tsx'), {
  closeWith: 'onCancel',
});

type Step =
  | { kind: 'loading' }
  /** `tabs`: a Sheet's tab names, when the client lists them. */
  | { kind: 'mapping'; grid: string[][]; tabs?: string[] }
  | { kind: 'package' }
  | { kind: 'error'; message: string };

/**
 * A native Google Sheet picked with Link from Google Drive (or reopened with Columns): read
 * through the Sheets API and mapped like a plain table, so headers the importer doesn't know
 * (say "Passive Verb") are mapped by hand instead of every row being skipped.
 */
export interface PickedGoogleSheet {
  id: string;
  name: string;
  mimeType: string;
  format: 'sheet';
  url?: string;
}

export type DriveLinkItem = PickedDriveFile | PickedGoogleSheet;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function deckKind(file: DriveLinkItem): 'google_sheets' | 'google_drive_file' {
  return file.format === 'sheet' ? 'google_sheets' : 'google_drive_file';
}

async function readGrid(
  platform: SourceRunContext['platform'],
  file: DriveLinkItem,
): Promise<{ grid: string[][]; tabs?: string[] }> {
  if (file.format === 'sheet') {
    // The first tab with cards: the one this mapping is for (each other tab is its own deck).
    const client = await platform.getGoogleSourcesClient();
    const read = await readFirstFilledSheetTab(client, file.id);
    const tabs = sheetTabNames(read);
    return tabs ? { grid: read.values, tabs } : { grid: read.values };
  }
  // Through sourceRunner, so the Drive source shares its lazy chunk (no extra preload entry).
  const { downloadGoogleDriveFile, readGoogleDriveTable } = await import('./sourceRunner.ts');
  return {
    grid: await readGoogleDriveTable(platform, await downloadGoogleDriveFile(platform, file.id)),
  };
}

/** Links a mapped Sheet the Sheets way (Card ID write-back), saving the mapping on its source. */
async function linkSheet(
  file: PickedGoogleSheet,
  ctx: SourceRunContext,
  choice: LinkedFileMappingChoice,
): Promise<{
  registry: SourcesRegistry;
  notesTouched: number;
  warnings: number;
  /** Why nothing was pulled (its deck stays archived), instead of "0 note change(s)". */
  skipped?: string;
}> {
  const { linkPickedGoogleFiles } = await import('./sourceRunner.ts');
  const summary = await linkPickedGoogleFiles(
    [{ id: file.id, name: file.name, mimeType: file.mimeType, url: file.url ?? '' }],
    ctx,
    {
      defaultNoteTypeId: choice.noteTypeId,
      defaultLanguage: choice.language,
      columnMap: choice.columnMap,
    },
  );
  if (summary.errors.length > 0) throw new Error(summary.errors.join(' | '));
  const row = summary.registry.googleSources.find((s) => s.fileId === file.id);
  return {
    registry: summary.registry,
    notesTouched: summary.importedNotes,
    warnings: summary.warningsCount,
    ...(row?.skipReason && row.lastError ? { skipped: row.lastError } : {}),
  };
}

function activeDeckCount(state: { decks: ReadonlyMap<string, { archived: boolean }> }): number {
  let count = 0;
  for (const deck of state.decks.values()) if (!deck.archived) count += 1;
  return count;
}

/**
 * Links the plain files picked with "Link from Google Drive", one at a time: a `.csv` / `.tsv` /
 * `.xlsx` is downloaded and shown in the column-mapping step (like a linked OneDrive file); a
 * `.flashpkg` links with one tap. Lazy-loaded below the Sources action row.
 */
export default function GoogleDriveFileLinkPanel({
  files,
  onClose,
  onStatusMessage,
  onErrorMessage,
  onPendingReconciliation,
  onRegistry,
  onLinkFailed,
  confirmArchive,
}: Readonly<{
  files: readonly DriveLinkItem[];
  onClose: () => void;
  onStatusMessage: (msg: string) => void;
  onErrorMessage: (msg: string | null) => void;
  onPendingReconciliation: (rec: PendingXlsxReconciliation) => void;
  onRegistry: (registry: SourcesRegistry) => void;
  /** A failed link may still have saved its row (its error): the Sources panel reloads its list. */
  onLinkFailed?: () => void;
  /**
   * The Sources panel's archive preview (C9): linking a `.flashpkg` that matches a deck already
   * here asks before archiving the notes the new version drops. Absent, such a link is held.
   */
  confirmArchive?: SourceRunContext['confirmArchive'];
}>) {
  const { platform, state, getState, entitlement, getEventFactory, emitEvents } = useApp();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const file = files[index];
  const firstStep = (f: DriveLinkItem): Step =>
    f.format === 'flashpkg' ? { kind: 'package' } : { kind: 'loading' };
  const [step, setStep] = useState<Step>(() => (file ? firstStep(file) : { kind: 'loading' }));
  // The next file (or a new platform) starts at its first step in the same render.
  const [stepFor, setStepFor] = useState({ file, platform });
  if (stepFor.file !== file || stepFor.platform !== platform) {
    setStepFor({ file, platform });
    if (file) setStep(firstStep(file));
  }

  useEffect(() => {
    if (!file) {
      onClose();
      return undefined;
    }
    if (file.format === 'flashpkg') return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const read = await readGrid(platform, file);
        if (!cancelled) setStep({ kind: 'mapping', ...read });
      } catch (err) {
        if (!cancelled) setStep({ kind: 'error', message: errorText(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, platform]);

  if (!file) return null;

  const next = () => setIndex((i) => i + 1);

  const link = async (choice?: LinkedFileMappingChoice) => {
    const isNewDeck = file.format === 'flashpkg' || !linkedFileDeck(state, deckKind(file), file.id);
    if (isNewDeck) {
      const gate = canCreateOrImportDeck(activeDeckCount(state), entitlement);
      if (!gate.allowed) {
        setStep({ kind: 'error', message: gate.reason ?? 'Free tier deck limit reached.' });
        return;
      }
    }
    setBusy(true);
    onErrorMessage(null);
    const ctx: SourceRunContext = {
      platform,
      getState,
      getEventFactory,
      emitEvents,
      entitlement,
      ...(confirmArchive ? { confirmArchive } : {}),
    };
    try {
      if (file.format === 'sheet') {
        if (!choice) return;
        const res = await linkSheet(file, ctx, choice);
        onRegistry(res.registry);
        const warned = res.warnings > 0 ? `, ${res.warnings} warning(s) on its row below` : '';
        onStatusMessage(
          res.skipped
            ? `Linked "${file.name}" but read nothing: ${res.skipped}`
            : `Linked "${file.name}" from Google Sheets: ${res.notesTouched} note change(s)${warned}. It refreshes with your other sources.`,
        );
        next();
        return;
      }
      const { linkGoogleDriveFile } = await import('./sourceRunner.ts');
      const res = await linkGoogleDriveFile(file, ctx, choice);
      onRegistry(res.registry);
      if (res.pending) onPendingReconciliation(res.pending);
      onStatusMessage(
        res.pending
          ? `Linked "${file.name}", but some rows look renamed. Match them in the prompt below to keep review history.`
          : `Linked "${file.name}" from Google Drive: ${res.notesTouched} note change(s). It refreshes with your other sources.`,
      );
      next();
    } catch (err) {
      setStep({ kind: 'error', message: errorText(err) });
      onLinkFailed?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="gdrive-file-link-panel"
      className="flex max-h-[32rem] min-h-[12rem] flex-col gap-2 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">
          Link Google Drive files{files.length > 1 ? ` (${index + 1} of ${files.length})` : ''}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="rounded-lg border border-[var(--border)] px-2 py-1 hover:bg-[var(--surface-2)] disabled:opacity-40"
        >
          Close
        </button>
      </div>

      {/* The panel only caps its height, so the body scrolls: a Sheet's tab notice and columns
          would otherwise clip "Link this file" off the bottom (owner, 6 Dec 2026). */}
      <div data-testid="gdrive-file-link-body" className="min-h-0 flex-1 overflow-y-auto">
        {step.kind === 'loading' && (
          <p role="status" className="text-[11px] text-[var(--muted)]">
            Reading “{file.name}” from Google Drive…
          </p>
        )}

        {step.kind === 'error' && (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
              {step.message}
            </p>
            <button
              type="button"
              data-testid="gdrive-file-skip-btn"
              onClick={next}
              className="rounded-lg border border-[var(--border)] px-2 py-1 hover:bg-[var(--surface-2)]"
            >
              {index + 1 < files.length ? 'Skip this file' : 'Done'}
            </button>
          </div>
        )}

        {step.kind === 'package' && (
          <div className="flex flex-col items-start gap-2">
            <p className="text-[11px] text-[var(--muted)]">
              “{file.name}” is a deck package. Linking imports its decks now and re-imports them
              whenever the file changes in Google Drive (your review history is kept).
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                data-testid="gdrive-package-link-btn"
                disabled={busy}
                onClick={() => void link()}
                className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-semibold text-white hover:opacity-90 disabled:opacity-40"
              >
                {busy ? 'Linking…' : 'Link this package'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={next}
                className="rounded-lg border border-[var(--border)] px-2 py-1 hover:bg-[var(--surface-2)] disabled:opacity-40"
              >
                Skip
              </button>
            </div>
          </div>
        )}

        {step.kind === 'mapping' && file.format === 'sheet' && (
          <TabsNotice text={sheetTabsNotice(step.tabs)} />
        )}
        {step.kind === 'mapping' && (
          <Suspense fallback={null}>
            <LazyLinkedFileMapping
              key={file.id}
              fileName={file.name}
              grid={step.grid}
              existingDeck={linkedFileDeck(state, deckKind(file), file.id)}
              busy={busy}
              testIdPrefix="gdrive"
              cancelLabel="Skip"
              onLink={(choice) => void link(choice)}
              onCancel={next}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
