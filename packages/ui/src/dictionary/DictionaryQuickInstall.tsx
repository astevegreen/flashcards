import { isPackForActiveLanguages } from '@flash/core';
import type { PackCatalogEntry, PackInstallProgress } from '@flash/platform';
import { useEffect, useState } from 'react';
import { useApp } from '../state/AppContext.tsx';
import { useActiveLanguages } from '../state/useActiveLanguages.ts';
import { describePackError } from '../sync/describeSyncError.ts';

function formatMegabytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function progressText(p: PackInstallProgress | null): string {
  if (!p) return 'Installing…';
  if (p.phase === 'downloading' && p.totalBytes) {
    return `Downloading ${Math.round(((p.loadedBytes ?? 0) / p.totalBytes) * 100)}%`;
  }
  return p.phase === 'downloading' ? 'Downloading…' : 'Installing…';
}

/**
 * The dictionaries for the languages in use, with Install buttons, right where a word would be
 * looked up (the empty Dictionary tab) instead of only under Settings. Optional packs stay in
 * Settings. Renders nothing while the catalog loads or when it lists nothing for these languages.
 */
export function DictionaryQuickInstall({ onInstalled }: Readonly<{ onInstalled: () => void }>) {
  const { platform } = useApp();
  const { languages, known } = useActiveLanguages();
  const [catalog, setCatalog] = useState<PackCatalogEntry[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState<PackInstallProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedEntry, setFailedEntry] = useState<PackCatalogEntry | null>(null);

  useEffect(() => {
    if (!platform.getPackManager) return undefined;
    let cancelled = false;
    void platform
      .getPackManager()
      .then(async (mgr) => {
        const url = mgr.getCatalogUrl();
        if (!url) return;
        const cat = await mgr.fetchCatalog(url);
        if (!cancelled) setCatalog(cat.packs);
      })
      .catch(() => {
        // The Settings button below still leads to the full pack manager and its error.
      });
    return () => {
      cancelled = true;
    };
  }, [platform]);

  const packs = (catalog ?? []).filter(
    (p) => p.kind === 'dictionary' && !p.optional && isPackForActiveLanguages(languages, p, known),
  );
  if (packs.length === 0) return null;

  const install = async (entry: PackCatalogEntry) => {
    if (!platform.getPackManager) return;
    setBusyId(entry.id);
    setProgress(null);
    setError(null);
    setFailedEntry(null);
    try {
      const mgr = await platform.getPackManager();
      await mgr.installPackFromCatalog(entry, setProgress);
      onInstalled();
    } catch (err) {
      setError(describePackError(err, typeof navigator === 'undefined' ? true : navigator.onLine));
      setFailedEntry(entry);
    } finally {
      setBusyId(null);
      setProgress(null);
    }
  };

  return (
    <div data-testid="dict-quick-install" className="flex w-full max-w-md flex-col gap-2 text-left">
      {packs.map((entry) => (
        <div
          key={entry.id}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3"
        >
          <div className="min-w-0 flex-1 basis-40 break-keep">
            <p className="text-xs font-semibold">{entry.name}</p>
            <p className="text-[11px] text-[var(--muted)]">
              {entry.entry_count.toLocaleString()} entries ·{' '}
              {formatMegabytes(entry.compressed_bytes)}
            </p>
          </div>
          <button
            type="button"
            data-testid={`dict-quick-install-${entry.id}`}
            disabled={busyId !== null}
            onClick={() => void install(entry)}
            className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
          >
            {busyId === entry.id ? progressText(progress) : 'Install'}
          </button>
        </div>
      ))}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-700 dark:text-rose-300"
        >
          <span className="min-w-0 flex-1">{error}</span>
          {failedEntry && (
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void install(failedEntry)}
              className="shrink-0 rounded-lg border border-rose-500/40 bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--fg)] hover:bg-[var(--surface-2)] disabled:opacity-40"
            >
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
