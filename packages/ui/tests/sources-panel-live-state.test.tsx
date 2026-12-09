// @vitest-environment happy-dom
// A Sources run (Refresh Sources here) reads the live collection, not the state the panel captured
// when it rendered: sync or a reset may replace the collection while the run awaits the network,
// and a run that kept reading the old one would plan its events against decks that are gone. The
// same fix as Bring my cards (#253).
import type { FamilyCatalogSubscription } from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SourcesPanel } from '../src/components/SourcesPanel.tsx';
import type * as Runner from '../src/sources/sourceRunner.ts';
import type { SourceRunContext } from '../src/sources/sourcesRegistry.ts';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';

const CATALOG: FamilyCatalogSubscription = {
  id: 'cat-1',
  url: 'https://example.test/index.json',
  name: 'Family',
  packages: [],
};

const runs = vi.hoisted(() => [] as { ctx: unknown; finish: () => Promise<void> }[]);
vi.mock('../src/sources/sourceRunner.ts', async (importOriginal) => {
  const real = await importOriginal<typeof Runner>();
  return {
    ...real,
    // One linked catalog, so Refresh Sources is enabled.
    loadSourcesRegistry: async (...args: Parameters<typeof real.loadSourcesRegistry>) => ({
      ...(await real.loadSourcesRegistry(...args)),
      catalogs: [CATALOG],
    }),
    // Holds the run open until the test finishes it, keeping the context it was given.
    refreshAllSources: (ctx: SourceRunContext) =>
      new Promise((resolve) => {
        runs.push({
          ctx,
          finish: async () =>
            resolve({
              registry: {
                ...(await real.loadSourcesRegistry(ctx.platform, ctx.getState())),
                catalogs: [CATALOG],
              },
              errors: [],
              cancelled: [],
              pendingReconciliations: [],
            }),
        });
      }),
  };
});

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  runs.length = 0;
});

describe('Sources panel runs', () => {
  it('read the live collection when it is replaced mid-run', async () => {
    mounted = await mountWithApp(
      <SourcesPanel onStatusMessage={vi.fn()} onErrorMessage={vi.fn()} />,
    );
    const m = mounted;
    let refresh: HTMLButtonElement | null = null;
    for (let i = 0; i < 100 && !refresh; i += 1) {
      refresh = m.container.querySelector<HTMLButtonElement>(
        '[data-testid="refresh-sources-btn"]:not([disabled])',
      );
      await flush(1);
    }
    await act(async () => must(refresh, 'Refresh Sources').click());
    for (let i = 0; i < 100 && runs.length === 0; i += 1) await flush(1);
    const run = must(runs[0], 'the refresh run');
    const ctx = run.ctx as SourceRunContext;
    const before = ctx.getState();
    expect(before).toBe(m.app().state);

    // The collection is replaced while the run waits (a reset; sync's replace works the same way).
    await act(async () => {
      await m.app().resetLocalData();
    });
    await flush(4);
    expect(m.app().state).not.toBe(before);
    expect(ctx.getState()).toBe(m.app().state);

    await act(() => run.finish());
    await flush(4);
  }, 20_000);
});
