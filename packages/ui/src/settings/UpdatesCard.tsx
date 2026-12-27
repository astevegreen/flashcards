import type { AppUpdateResult, AppUpdates } from '@flash/platform';
import { useState } from 'react';
import { useApp } from '../state/AppContext.tsx';
import { WHATS_NEW } from './whatsNew.ts';

type Status = 'idle' | 'checking' | 'failed' | 'restarting' | AppUpdateResult;

const MESSAGES = {
  idle: '',
  checking: 'Checking…',
  failed: 'Could not check for updates. Make sure you are online, then try again.',
  restarting: 'Saving your work before restarting…',
  current: 'You have the newest version.',
  ready: 'A newer version is ready. Restart to use it.',
  offered:
    'A newer version is available. Use the message at the bottom of the screen to install it.',
  unsaved: 'Some changes are not saved yet, so the app did not restart. Save them, then try again.',
  managed: 'This copy is updated by the store or person you got it from.',
} as const;

const BTN =
  'min-h-11 shrink-0 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50';

/** Settings → About: the running version, a way to a newer one, and what changed. */
export function UpdatesCard({ updates }: Readonly<{ updates: AppUpdates }>) {
  const { whenSaved } = useApp();
  const [status, setStatus] = useState<Status>('idle');
  const [unsaved, setUnsaved] = useState(false);
  const { version, store } = updates;
  const busy = status === 'checking' || status === 'restarting';
  const ready = typeof status === 'object' && status.kind === 'ready' ? status : undefined;

  const check = async () => {
    setStatus('checking');
    try {
      setStatus((await updates.check?.(whenSaved)) ?? 'idle');
    } catch {
      setStatus('failed');
    }
  };
  const restart = async (update: Extract<AppUpdateResult, { kind: 'ready' }>) => {
    setStatus('restarting');
    setUnsaved(false);
    try {
      await update.restart();
    } catch {
      setUnsaved(true);
      setStatus(update);
    }
  };

  const kind = typeof status === 'object' ? status.kind : status;

  return (
    <div
      data-testid="updates-card"
      className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Version</h3>
          <p data-testid="app-version" className="text-xs text-[var(--muted)]">
            {version}
          </p>
        </div>
        {store?.url && (
          <a
            href={store.url}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="update-store-link"
            className={`inline-flex items-center ${BTN}`}
          >
            Open {store.name}
          </a>
        )}
        {updates.check && !ready && (
          <button
            type="button"
            data-testid="update-check-btn"
            disabled={busy}
            onClick={() => void check()}
            className={BTN}
          >
            Check for updates
          </button>
        )}
        {ready && (
          <button
            type="button"
            data-testid="update-restart-btn"
            onClick={() => void restart(ready)}
            className="min-h-11 shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
          >
            Restart now
          </button>
        )}
      </div>
      {store ? (
        <p className="text-xs text-[var(--muted)]">New versions come from {store.name}.</p>
      ) : (
        <output data-testid="update-status" className="block text-xs text-[var(--muted)]">
          {MESSAGES[ready && unsaved ? 'unsaved' : kind]}
        </output>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer py-1 font-medium">What’s new</summary>
        {WHATS_NEW.map((release) => (
          <div key={release.version} className="mt-1 text-[var(--muted)]">
            <p className="font-semibold text-[var(--fg)]">Version {release.version}</p>
            <ul className="list-disc pl-5">
              {release.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          </div>
        ))}
      </details>
    </div>
  );
}
