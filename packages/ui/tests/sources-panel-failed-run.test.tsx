// @vitest-environment happy-dom
// A Sources run that fails may still have saved the sources registry (a failed cloud link saves
// its row's error before it throws). The panel's catch blocks used to show only the error, so the
// list on screen kept the copy from before the run: they now read the saved registry again.
import type { PackageSubscription, PlatformServices, SourcesRegistry } from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SourcesPanel } from '../src/components/SourcesPanel.tsx';
import { LINKED_SOURCES_KV_KEY } from '../src/sources/sourcesRegistry.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';

const SUB: PackageSubscription = {
  id: 'pkgurl:words',
  url: 'https://example.test/words.flashpkg',
  title: 'Words',
  lastStatus: 'synced',
};

function registry(extra: Partial<SourcesRegistry> = {}): SourcesRegistry {
  return {
    googleSources: [],
    localFolders: [],
    packageSubscriptions: [{ ...SUB }],
    catalogs: [],
    ...extra,
  };
}

async function waitFor<T>(find: () => T | null | undefined, what: string): Promise<T> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const found = find();
    if (found) return found;
    await flush(1);
  }
  return must(find(), what);
}

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

describe('Sources panel after a failed run', () => {
  it('shows the registry the run saved before it failed', async () => {
    const storage = createMemoryStorage();
    await storage.setKv(LINKED_SOURCES_KV_KEY, registry());
    let armed = false;
    const fetchPackage = vi.fn(async () => {
      // The app's launch check may ask first: nothing new for it.
      if (!armed) return { notModified: true, bytes: new Uint8Array() };
      // The run saved the registry (here: a catalog added meanwhile), then failed.
      await storage.setKv(
        LINKED_SOURCES_KV_KEY,
        registry({
          catalogs: [
            { id: 'cat-1', url: 'https://example.test/index.json', name: 'Family', packages: [] },
          ],
        }),
      );
      throw new Error('Network down');
    });
    const platform = createTestPlatform(storage, {
      getPackageFetcher: async () => ({ fetchPackage }) as never,
    } as Partial<PlatformServices>);
    const onErrorMessage = vi.fn();
    mounted = await mountWithApp(
      <SourcesPanel onStatusMessage={vi.fn()} onErrorMessage={onErrorMessage} />,
      { platform },
    );
    const m = mounted;
    // The panel's runner chunk loads lazily: a cold transform can take seconds.
    const check = await waitFor(
      () =>
        [...m.container.querySelectorAll<HTMLButtonElement>('button')].find(
          (b) => b.textContent?.trim() === 'Check Update' && !b.disabled,
        ),
      'Check Update',
    );
    expect(m.container.querySelector('[data-testid="family-catalog-card"]')).toBeNull();

    armed = true;
    await act(async () => check.click());
    const card = await waitFor(
      () => m.container.querySelector('[data-testid="family-catalog-card"]'),
      'the catalog the run saved',
    );
    expect(onErrorMessage).toHaveBeenLastCalledWith('Network down');
    expect(card.textContent).toContain('Family');
  }, 30_000);
});
