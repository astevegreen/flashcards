import { beforeEach, describe, expect, it, vi } from 'vitest';

// A plain function rather than vi.fn(): vitest reports a vi.fn() rejection as a test error even
// when the caller catches it, and the rejection is the case under test here.
const shell = vi.hoisted(() => ({
  calls: [] as unknown[][],
  answer: (): Promise<unknown> => Promise.resolve(true),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => {
    shell.calls.push(args);
    return shell.answer();
  },
}));

const plugin = vi.hoisted(() => ({ steps: [] as string[], upToDate: false }));
vi.mock('@tauri-apps/plugin-updater', () => ({
  check: () =>
    Promise.resolve(
      plugin.upToDate
        ? null
        : {
            version: '0.2.0',
            download: () => {
              plugin.steps.push('download');
              return Promise.resolve();
            },
            install: () => {
              plugin.steps.push('install');
              return Promise.resolve();
            },
          },
    ),
}));
vi.mock('@tauri-apps/plugin-process', () => ({
  relaunch: () => {
    plugin.steps.push('relaunch');
    return Promise.resolve();
  },
}));

const { checkForDesktopUpdate, desktopUpdaterEnabled } = await import('../src/native/updater.ts');

describe('installing a desktop update', () => {
  beforeEach(() => {
    plugin.steps = [];
    plugin.upToDate = false;
  });

  it('finds nothing when the release endpoint has no newer version', async () => {
    plugin.upToDate = true;
    expect(await checkForDesktopUpdate()).toBeNull();
  });

  const found = async () => {
    const update = await checkForDesktopUpdate();
    if (!update) throw new Error('expected an update');
    return update;
  };

  it('downloads, then waits for beforeRestart before it installs and relaunches', async () => {
    const update = await found();
    expect(update.version).toBe('0.2.0');
    let finishSaving!: () => void;
    const beforeRestart = () =>
      new Promise<void>((resolve) => {
        plugin.steps.push('saving');
        finishSaving = resolve;
      });
    const installing = update.install(beforeRestart);
    await new Promise((r) => setTimeout(r, 10));
    expect(plugin.steps).toEqual(['download', 'saving']);
    finishSaving();
    await installing;
    expect(plugin.steps).toEqual(['download', 'saving', 'install', 'relaunch']);
  });

  it('installs without a beforeRestart', async () => {
    await (await found()).install();
    expect(plugin.steps).toEqual(['download', 'install', 'relaunch']);
  });
});

describe('desktopUpdaterEnabled', () => {
  beforeEach(() => {
    shell.calls = [];
  });

  it('asks the shell through updater_enabled', async () => {
    shell.answer = () => Promise.resolve(true);
    expect(await desktopUpdaterEnabled()).toBe(true);
    expect(shell.calls).toEqual([['updater_enabled']]);
  });

  it('an older shell without the command means no updater', async () => {
    shell.answer = () => Promise.reject(new Error('Command updater_enabled not found'));
    expect(await desktopUpdaterEnabled()).toBe(false);
  });

  it.each([false, 'true', 1, null, undefined, {}])(
    'only an exact true enables it (%s)',
    async (value) => {
      shell.answer = () => Promise.resolve(value);
      expect(await desktopUpdaterEnabled()).toBe(false);
    },
  );
});
