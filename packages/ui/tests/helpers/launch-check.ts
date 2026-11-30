// Lets a render test wait for AppProvider's launch check before it acts. A test file mocks the
// module with the tracked copy:
//   vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
//     (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
//   );
import { act } from 'react';
import { expect, vi } from 'vitest';
import type * as LaunchSourceCheck from '../../src/sources/launchSourceCheck.ts';
import { flush } from './app-harness.tsx';

// The launch check's own promise, so a test waits for the check to finish rather than for a guessed delay (a
// fixed 80 ms plus five ticks timed out when parallel gates loaded the machine).
const runs: Promise<void>[] = [];

export function trackLaunchCheck(actual: typeof LaunchSourceCheck): typeof LaunchSourceCheck {
  return {
    ...actual,
    runLaunchSourceCheck: (...args) => {
      const run = actual.runLaunchSourceCheck(...args);
      runs.push(run);
      return run;
    },
  };
}

/**
 * The check starts 50 ms after first paint and lazy-loads its modules; waits until it has started,
 * then for it to finish.
 */
export async function whenLaunchCheckDone(timeout = 4_000): Promise<void> {
  await vi.waitFor(
    async () => {
      await flush(1);
      expect(runs).toHaveLength(1);
    },
    { timeout, interval: 20 },
  );
  await act(async () => {
    await runs[0];
  });
}

/** Forgets the tracked runs, between tests. */
export function resetLaunchCheck(): void {
  runs.length = 0;
}
