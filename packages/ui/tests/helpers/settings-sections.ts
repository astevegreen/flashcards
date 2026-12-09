// Shared by the Settings section tests: a clean device per test, waiting for lazy chunks, and
// which sections are open.
import { afterEach, beforeEach, vi } from 'vitest';
import { SETTINGS_SECTIONS } from '../../src/settings/sectionRequest.ts';
import { flush, type Mounted } from './app-harness.tsx';
import { teardownMounted } from './mounted-dom.ts';

/**
 * Registers the hooks that give each test a device with nothing remembered and unmount what it
 * mounted. The test stores what it mounts in `.mounted`.
 */
export function settingsTestSetup(): { mounted: Mounted | undefined } {
  const state: { mounted: Mounted | undefined } = { mounted: undefined };
  const clearStorage = () => {
    localStorage.clear();
    sessionStorage.clear();
  };
  beforeEach(clearStorage);
  afterEach(async () => {
    state.mounted = await teardownMounted(state.mounted);
    clearStorage();
  });
  return state;
}

/** Retries `assertion` while lazy chunks and effects settle. */
export const settle = <T>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 4_000, interval: 20 },
  );

/** The ids of the sections whose body is showing. */
export const openSections = (m: Mounted) =>
  SETTINGS_SECTIONS.map((s) => s.id).filter(
    (id) => m.container.querySelector<HTMLElement>(`#settings-${id}-body`)?.hidden === false,
  );
