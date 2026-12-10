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

const { desktopUpdaterEnabled } = await import('../src/native/updater.ts');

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
