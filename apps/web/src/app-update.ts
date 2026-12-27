import type { AppUpdateResult } from '@flash/platform';
// Not a lazy import: once a new version is installed, the old build's unloaded chunks are gone.
import { saveBeforeRestart, showUpdateBanner } from './desktop-update.tsx';

/**
 * Settings' "Check for updates" on the web and desktop, loaded when it is pressed. On phones the
 * store updates the app, so `main.tsx` gives those shells a store link instead.
 */

/** How long a new version may take to download before the check gives up. */
export const INSTALL_LIMIT_MS = 90_000;

/** The built script and stylesheet names in a page: they carry content hashes, so they name a build. */
export function buildAssets(page: Document): string[] {
  return [...page.querySelectorAll('script[type="module"][src], link[rel="stylesheet"][href]')].map(
    (el) => el.getAttribute('src') ?? el.getAttribute('href') ?? '',
  );
}

/** Resolves once `worker` serves the new version; rejects if it fails or takes too long. */
export function workerActivated(
  worker: Pick<ServiceWorker, 'state' | 'addEventListener' | 'removeEventListener'>,
  limitMs = INSTALL_LIMIT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      worker.removeEventListener('statechange', look);
      settle();
    };
    const look = () => {
      if (worker.state === 'activated') finish(resolve);
      else if (worker.state === 'redundant') finish(() => reject(new Error('Update failed')));
    };
    const timer = setTimeout(() => finish(() => reject(new Error('Update timed out'))), limitMs);
    worker.addEventListener('statechange', look);
    look();
  });
}

/**
 * The service worker updates itself in the background, so it can already hold a newer version than
 * the one on screen. Comparing the page it now serves with the open one catches that case too.
 */
export async function checkWebUpdate(whenSaved: () => Promise<void>): Promise<AppUpdateResult> {
  const registration = await navigator.serviceWorker?.getRegistration();
  if (registration) {
    await registration.update();
    const incoming = registration.installing ?? registration.waiting;
    if (incoming) await workerActivated(incoming);
  }
  const response = await fetch('/', { cache: 'no-store' });
  if (!response.ok) throw new Error(`Update check failed (${response.status})`);
  const newest = new DOMParser().parseFromString(await response.text(), 'text/html');
  const running = new Set(buildAssets(document));
  if (buildAssets(newest).every((asset) => running.has(asset))) return { kind: 'current' };
  return {
    kind: 'ready',
    restart: async () => {
      await saveBeforeRestart(whenSaved);
      window.location.reload();
    },
  };
}

/** An update found here gets the same install banner as the check at launch. */
export async function checkDesktopUpdate(whenSaved: () => Promise<void>): Promise<AppUpdateResult> {
  const { checkForDesktopUpdate, desktopUpdaterEnabled } =
    await import('@flash/platform-tauri/updater');
  if (!(await desktopUpdaterEnabled())) return { kind: 'managed' };
  const update = await checkForDesktopUpdate();
  if (!update) return { kind: 'current' };
  showUpdateBanner(update, whenSaved);
  return { kind: 'offered' };
}
