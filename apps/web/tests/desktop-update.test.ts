// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopUpdate } from '@flash/platform-tauri/updater';
import {
  resetUpdateCheckForTests,
  runDesktopUpdateCheck,
  shouldCheckForUpdate,
  showUpdateBanner,
} from '../src/desktop-update.tsx';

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

  it('offers "Install and restart" and installs on click', async () => {
    const install = vi.fn(() => new Promise<void>(() => undefined));
    await act(async () => showUpdateBanner({ version: '0.2.0', install }));
    // The message is the live region (<output>, implicit role="status"); the buttons are not.
    const live = banner()?.querySelector('output');
    expect(live?.textContent).toBe('Version 0.2.0 is available.');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(document.querySelector('[data-testid="update-install-btn"]')?.textContent).toBe(
      'Install and restart',
    );
    await click('update-install-btn');
    expect(install).toHaveBeenCalledTimes(1);
    expect(banner()?.querySelector('output')?.textContent).toContain('Installing version 0.2.0');
    expect(document.querySelector('[data-testid="update-dismiss-btn"]')).toBeNull();
  });

  it('"Not now" removes it', async () => {
    await act(async () => showUpdateBanner({ version: '0.2.0', install: vi.fn() }));
    await click('update-dismiss-btn');
    expect(banner()).toBeNull();
    expect(document.querySelector('[data-flash-update]')).toBeNull();
  });

  it('says so when the install fails', async () => {
    const install = vi.fn(() => Promise.reject(new Error('signature mismatch')));
    await act(async () => showUpdateBanner({ version: '0.2.0', install }));
    await click('update-install-btn');
    expect(banner()?.textContent).toContain('could not be installed');
    expect(document.querySelector('[data-testid="update-dismiss-btn"]')?.textContent).toBe('Close');
  });
});
