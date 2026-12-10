import { invoke } from '@tauri-apps/api/core';

/** An update the direct-download desktop build can install. */
export interface DesktopUpdate {
  version: string;
  /** Downloads, verifies (updater signature) and installs it, then restarts the app. */
  install(): Promise<void>;
}

/**
 * Whether this build checks for updates: only a release build given an updater key does
 * (`apps/desktop/src-tauri/src/updater.rs`). Dev builds, CI builds and the Microsoft Store build
 * (which the Store updates) answer false, and an older shell without the command fails: false too.
 */
export async function desktopUpdaterEnabled(): Promise<boolean> {
  try {
    return (await invoke<boolean>('updater_enabled')) === true;
  } catch {
    return false;
  }
}

/**
 * Asks the release endpoint (GitHub Releases `latest.json`) for a newer version. Call only when
 * `desktopUpdaterEnabled()`: the updater plugin is not registered otherwise.
 */
export async function checkForDesktopUpdate(): Promise<DesktopUpdate | null> {
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    install: async () => {
      // On Windows the installer closes the app and starts it again; elsewhere relaunch here.
      await update.downloadAndInstall();
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    },
  };
}
