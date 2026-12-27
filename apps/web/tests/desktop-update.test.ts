// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopUpdate } from '@flash/platform-tauri/updater';
import {
  resetUpdateCheckForTests,
  runDesktopUpdateCheck,
  SAVE_BEFORE_RESTART_MS,
  saveBeforeRestart,
  shouldCheckForUpdate,
  showUpdateBanner,
  startDesktopUpdateCheck,
} from '../src/desktop-update.tsx';

const updater = vi.hoisted(() => ({
  desktopUpdaterEnabled: vi.fn<() => Promise<boolean>>(),
  checkForDesktopUpdate: vi.fn<() => Promise<DesktopUpdate | null>>(),
}));
vi.mock('@flash/platform-tauri/updater', () => updater);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { runtime: 'tauri', dev: false, updaterEnabled: true, alreadyChecked: false } as const;

describe('shouldCheckForUpdate', () => {
  it('checks in a Tauri release build given an updater key, once', () => {
    expect(shouldCheckForUpdate(base)).toBe(true);
  });

  it.each([
    ['the web build', { runtime: null }],
    ['the Capacitor shells', { runtime: 'capacitor' }],
    ['a dev build', { dev: true }],
    ['a build without an updater key (CI, Microsoft Store)', { updaterEnabled: false }],
    ['a second time in one launch', { alreadyChecked: true }],
  ] as const)('does not check in %s', (_name, change) => {
    expect(shouldCheckForUpdate({ ...base, ...change })).toBe(false);
  });
});

describe('runDesktopUpdateCheck', () => {
  const update: DesktopUpdate = { version: '0.2.0', install: () => Promise.resolve() };
  const deps = () => ({
    updaterEnabled: vi.fn(() => Promise.resolve(true)),
    check: vi.fn(() => Promise.resolve<DesktopUpdate | null>(update)),
    show: vi.fn(),
  });

  beforeEach(() => resetUpdateCheckForTests());

  it('shows the banner when an update exists, and checks only once per launch', async () => {
    const d = deps();
    expect(await runDesktopUpdateCheck({ runtime: 'tauri', dev: false }, d)).toBe('shown');
    expect(d.show).toHaveBeenCalledWith(update);
    expect(await runDesktopUpdateCheck({ runtime: 'tauri', dev: false }, d)).toBe('skipped');
    expect(d.check).toHaveBeenCalledTimes(1);
  });

  it('never asks the shell outside a Tauri release build', async () => {
    const d = deps();
    expect(await runDesktopUpdateCheck({ runtime: null, dev: false }, d)).toBe('skipped');
    expect(await runDesktopUpdateCheck({ runtime: 'tauri', dev: true }, d)).toBe('skipped');
    expect(d.updaterEnabled).not.toHaveBeenCalled();
  });

  it('does not check when the shell has no updater key', async () => {
    const d = deps();
    d.updaterEnabled.mockResolvedValue(false);
    expect(await runDesktopUpdateCheck({ runtime: 'tauri', dev: false }, d)).toBe('skipped');
    expect(d.check).not.toHaveBeenCalled();
  });

  it('stays silent when there is no update or the check fails', async () => {
    const none = deps();
    none.check.mockResolvedValue(null);
    expect(await runDesktopUpdateCheck({ runtime: 'tauri', dev: false }, none)).toBe('none');
    resetUpdateCheckForTests();
    const failing = deps();
    failing.check.mockRejectedValue(new Error('offline'));
    expect(await runDesktopUpdateCheck({ runtime: 'tauri', dev: false }, failing)).toBe('failed');
    expect(none.show).not.toHaveBeenCalled();
    expect(failing.show).not.toHaveBeenCalled();
  });
});

describe('the update banner', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const banner = () => document.querySelector('[data-testid="update-banner"]');
  const click = async (id: string) => {
    await act(async () => {
      (document.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click();
      await Promise.resolve();
    });
  };

  const saved = () => Promise.resolve();
  const text = () => banner()?.querySelector('output')?.textContent;

  it('offers "Install and restart" and installs on click', async () => {
    const install = vi.fn(() => new Promise<void>(() => undefined));
    await act(async () => showUpdateBanner({ version: '0.2.0', install }, saved));
    // The message is the live region (<output>, implicit role="status"); the buttons are not.
    const live = banner()?.querySelector('output');
    expect(live?.textContent).toBe('Version 0.2.0 is available.');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('[data-testid="update-install-btn"]')?.textContent).toBe(
      'Install and restart',
    );
    await click('update-install-btn');
    expect(install).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Downloading version 0.2.0');
    expect(document.querySelector('[data-testid="update-install-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="update-dismiss-btn"]')).toBeNull();
  });

  it('saves queued writes before the restart, and says so while it waits', async () => {
    let finishSaving!: () => void;
    const whenSaved = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSaving = resolve;
        }),
    );
    const steps: string[] = [];
    let restarted!: Promise<void>;
    const install = vi.fn((beforeRestart?: () => Promise<void>) => {
      restarted = (async () => {
        steps.push('downloaded');
        await beforeRestart?.();
        steps.push('restart');
      })();
      return restarted;
    });
    await act(async () => showUpdateBanner({ version: '0.2.0', install }, whenSaved));
    await click('update-install-btn');
    expect(whenSaved).toHaveBeenCalledTimes(1);
    expect(text()).toBe('Saving your work before restarting…');
    // The restart has not happened while the writes are still being saved.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(steps).toEqual(['downloaded']);
    await act(async () => {
      finishSaving();
      await restarted;
    });
    expect(steps).toEqual(['downloaded', 'restart']);
    expect(text()).toContain('Installing version 0.2.0');
  });

  it('"Not now" removes it', async () => {
    await act(async () => showUpdateBanner({ version: '0.2.0', install: vi.fn() }, saved));
    await click('update-dismiss-btn');
    expect(banner()).toBeNull();
    expect(document.querySelector('[data-flash-update]')).toBeNull();
  });

  it('says so when the install fails', async () => {
    const install = vi.fn(() => Promise.reject(new Error('signature mismatch')));
    await act(async () => showUpdateBanner({ version: '0.2.0', install }, saved));
    await click('update-install-btn');
    expect(banner()?.textContent).toContain('could not be installed');
    expect(document.querySelector('[data-testid="update-dismiss-btn"]')?.textContent).toBe('Close');
  });

  it('shows one banner at a time, but a new check replaces one whose install failed', async () => {
    const install = vi.fn(() => Promise.reject(new Error('signature mismatch')));
    await act(async () => showUpdateBanner({ version: '0.2.0', install }, saved));
    await act(async () => showUpdateBanner({ version: '0.3.0', install }, saved));
    expect(document.querySelectorAll('[data-flash-update]')).toHaveLength(1);
    expect(text()).toContain('0.2.0');
    await click('update-install-btn');
    await act(async () => showUpdateBanner({ version: '0.3.0', install }, saved));
    expect(document.querySelectorAll('[data-flash-update]')).toHaveLength(1);
    expect(text()).toBe('Version 0.3.0 is available.');
  });
});

describe('startDesktopUpdateCheck', () => {
  beforeEach(() => {
    resetUpdateCheckForTests();
    updater.desktopUpdaterEnabled.mockReset().mockResolvedValue(true);
    updater.checkForDesktopUpdate.mockReset().mockResolvedValue(null);
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const banner = () => document.querySelector('[data-testid="update-banner"]');
  const start = (dev: boolean, whenSaved = () => Promise.resolve()) =>
    act(() => startDesktopUpdateCheck(dev, whenSaved));

  it('shows the update the shell found, and saves with the given whenSaved', async () => {
    const whenSaved = vi.fn(() => Promise.resolve());
    const install = vi.fn(async (beforeRestart?: () => Promise<void>) => beforeRestart?.());
    updater.checkForDesktopUpdate.mockResolvedValue({ version: '0.3.0', install });
    await start(false, whenSaved);
    expect(banner()?.textContent).toContain('Version 0.3.0 is available.');
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="update-install-btn"]')?.click();
      await Promise.resolve();
    });
    expect(install).toHaveBeenCalledTimes(1);
    expect(whenSaved).toHaveBeenCalledTimes(1);
  });

  it('shows nothing when there is no update', async () => {
    await start(false);
    expect(updater.checkForDesktopUpdate).toHaveBeenCalledTimes(1);
    expect(banner()).toBeNull();
  });

  it('does not check without an updater key, nor in a dev build', async () => {
    updater.desktopUpdaterEnabled.mockResolvedValue(false);
    await start(false);
    expect(updater.desktopUpdaterEnabled).toHaveBeenCalledTimes(1);
    resetUpdateCheckForTests();
    await start(true);
    expect(updater.desktopUpdaterEnabled).toHaveBeenCalledTimes(1);
    expect(updater.checkForDesktopUpdate).not.toHaveBeenCalled();
  });
});

describe('saveBeforeRestart', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves once the queued writes are saved', async () => {
    expect(await saveBeforeRestart(() => Promise.resolve(), 1_000)).toBe('saved');
  });

  it('a failed write does not hold the restart back', async () => {
    expect(await saveBeforeRestart(() => Promise.reject(new Error('quota')), 1_000)).toBe('saved');
  });

  it('a hung write holds it back only up to the bound', async () => {
    vi.useFakeTimers();
    let settled: string | undefined;
    const waiting = saveBeforeRestart(() => new Promise<void>(() => undefined)).then((r) => {
      settled = r;
      return r;
    });
    await vi.advanceTimersByTimeAsync(SAVE_BEFORE_RESTART_MS - 1);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting).toBe('timed-out');
  });
});
