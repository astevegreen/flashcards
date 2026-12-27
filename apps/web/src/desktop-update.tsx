import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DesktopUpdate } from '@flash/platform-tauri/updater';

/**
 * The direct-download desktop build's "Update available" banner. `main.tsx` imports this chunk
 * only inside the Tauri shell, after boot, so nothing here reaches the initial study-screen chunk
 * (§8). It checks once per launch, and only in a build given an updater key: never on the web, in
 * the Capacitor shells, in dev, or in the Microsoft Store build (the Store updates that one).
 */

export interface UpdateCheckContext {
  runtime: 'capacitor' | 'tauri' | null;
  /** A Vite dev server build (`import.meta.env.DEV`). */
  dev: boolean;
  /** The shell was built with an updater key and endpoint (`updater_enabled`). */
  updaterEnabled: boolean;
  /** This launch already checked. */
  alreadyChecked: boolean;
}

/** When to ask the release endpoint for an update. */
export function shouldCheckForUpdate(ctx: UpdateCheckContext): boolean {
  return ctx.runtime === 'tauri' && !ctx.dev && ctx.updaterEnabled && !ctx.alreadyChecked;
}

export interface UpdateCheckDeps {
  updaterEnabled: () => Promise<boolean>;
  check: () => Promise<DesktopUpdate | null>;
  /** Shows the banner; resolves once it is on screen. */
  show: (update: DesktopUpdate) => void;
}

let checked = false;

/** For tests: forget that this launch checked. */
export function resetUpdateCheckForTests(): void {
  checked = false;
}

/**
 * Checks once for an update and shows the banner when there is one. A failed check (offline, no
 * release yet, endpoint down) stays silent: the next launch tries again.
 */
export async function runDesktopUpdateCheck(
  ctx: Omit<UpdateCheckContext, 'updaterEnabled' | 'alreadyChecked'>,
  deps: UpdateCheckDeps,
): Promise<'shown' | 'none' | 'skipped' | 'failed'> {
  // Everything but the shell's answer first, so the web and dev builds never call into Tauri.
  if (!shouldCheckForUpdate({ ...ctx, updaterEnabled: true, alreadyChecked: checked })) {
    return 'skipped';
  }
  checked = true;
  try {
    if (!(await deps.updaterEnabled())) return 'skipped';
    const update = await deps.check();
    if (!update) return 'none';
    deps.show(update);
    return 'shown';
  } catch {
    return 'failed';
  }
}

/** How long the restart waits for queued writes before it goes ahead anyway. */
export const SAVE_BEFORE_RESTART_MS = 10_000;

/**
 * Waits for the queued writes to be saved, at most `limitMs`, so a hung write cannot hold the
 * update back forever. A write that failed stays failed (as on a writer handoff): the rest are saved.
 */
export async function saveBeforeRestart(
  whenSaved: () => Promise<void>,
  limitMs = SAVE_BEFORE_RESTART_MS,
): Promise<'saved' | 'timed-out'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<'timed-out'>((resolve) => {
    timer = setTimeout(() => resolve('timed-out'), limitMs);
  });
  const saved = whenSaved().then(
    () => 'saved' as const,
    () => 'saved' as const,
  );
  try {
    return await Promise.race([saved, limit]);
  } finally {
    clearTimeout(timer);
  }
}

type BannerState = 'idle' | 'downloading' | 'saving' | 'installing' | 'failed';

function bannerText(state: BannerState, version: string): string {
  if (state === 'failed') return 'The update could not be installed. Try again later.';
  if (state === 'downloading') return `Downloading version ${version}…`;
  if (state === 'saving') return 'Saving your work before restarting…';
  if (state === 'installing') return `Installing version ${version}…`;
  return `Version ${version} is available.`;
}

export function UpdateBanner({
  update,
  whenSaved,
  onDismiss,
  onFailed,
}: Readonly<{
  update: DesktopUpdate;
  /** The persist queue drained (`exposeWhenSaved`); the restart waits for it, bounded. */
  whenSaved: () => Promise<void>;
  onDismiss: () => void;
  onFailed?: () => void;
}>) {
  const [state, setState] = useState<BannerState>('idle');
  const install = () => {
    setState('downloading');
    update
      .install(async () => {
        setState('saving');
        await saveBeforeRestart(whenSaved);
        setState('installing');
      })
      .catch(() => {
        setState('failed');
        onFailed?.();
      });
  };
  return (
    <div
      data-testid="update-banner"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-md flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--fg)] shadow-lg"
    >
      {/* <output> is a status live region: screen readers announce each change of the text. */}
      <output aria-live="polite" className="min-w-0 flex-1">
        {bannerText(state, update.version)}
      </output>
      {state === 'idle' && (
        <button
          type="button"
          data-testid="update-install-btn"
          onClick={install}
          className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
        >
          Install and restart
        </button>
      )}
      {(state === 'idle' || state === 'failed') && (
        <button
          type="button"
          data-testid="update-dismiss-btn"
          onClick={onDismiss}
          className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium"
        >
          {state === 'failed' ? 'Close' : 'Not now'}
        </button>
      )}
    </div>
  );
}

/** Removes the banner whose install failed, so a new check can offer the update again. */
let dismissFailed: (() => void) | undefined;

/**
 * Mounts the banner in its own root beside the app; "Not now" removes it for this launch. One at a
 * time: a check in Settings leaves the launch check's banner, which may be mid-download, alone.
 */
export function showUpdateBanner(
  update: DesktopUpdate,
  whenSaved: () => Promise<void>,
  doc: Document = document,
): void {
  dismissFailed?.();
  if (doc.querySelector('[data-flash-update]')) return;
  const host = doc.createElement('div');
  host.dataset.flashUpdate = '';
  doc.body.appendChild(host);
  const root = createRoot(host);
  const dismiss = () => {
    root.unmount();
    host.remove();
    dismissFailed = undefined;
  };
  root.render(
    <UpdateBanner
      update={update}
      whenSaved={whenSaved}
      onDismiss={dismiss}
      onFailed={() => (dismissFailed = dismiss)}
    />,
  );
}

/** `main.tsx` calls this after boot inside the Tauri shell, with the app's `whenSaved`. */
export async function startDesktopUpdateCheck(
  dev: boolean,
  whenSaved: () => Promise<void>,
): Promise<void> {
  const { checkForDesktopUpdate, desktopUpdaterEnabled } =
    await import('@flash/platform-tauri/updater');
  await runDesktopUpdateCheck(
    { runtime: 'tauri', dev },
    {
      updaterEnabled: desktopUpdaterEnabled,
      check: checkForDesktopUpdate,
      show: (update) => showUpdateBanner(update, whenSaved),
    },
  );
}
