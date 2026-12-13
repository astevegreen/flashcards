// @vitest-environment happy-dom
// W12 (UIB-12, UIB-07): a linked-source row's error is announced (role="alert"), and a Sheet that
// lost its permission says "Permission needed" on its row, not Google's raw reply.
import { SyncTransportError } from '@flash/core';
import type { LinkedGoogleSource, PlatformServices, SourcesRegistry } from '@flash/platform';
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

const SHEET: LinkedGoogleSource = {
  id: 'gsheet:sheet-403',
  kind: 'google_sheets',
  fileId: 'sheet-403',
  name: 'Korean',
  uri: 'https://docs.google.com/spreadsheets/d/sheet-403/edit',
  allTabs: true,
  lastStatus: 'synced',
};

function registry(): SourcesRegistry {
  return {
    googleSources: [{ ...SHEET }],
    localFolders: [],
    packageSubscriptions: [],
    catalogs: [],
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

describe('a linked-source row error', () => {
  it('is announced, and a lost Sheet permission reads "Permission needed"', async () => {
    const storage = createMemoryStorage();
    await storage.setKv(LINKED_SOURCES_KV_KEY, registry());
    const readSheet = vi.fn(async () => {
      throw new SyncTransportError('PERMISSION_DENIED', 'raw Google reply', 403);
    });
    const platform = createTestPlatform(storage, {
      getGoogleSourcesClient: async () => ({ readSheet }) as never,
    } as Partial<PlatformServices>);
    const onErrorMessage = vi.fn();
    mounted = await mountWithApp(
      <SourcesPanel onStatusMessage={vi.fn()} onErrorMessage={onErrorMessage} />,
      { platform },
    );
    const m = mounted;
    const rowOf = () => m.container.querySelector(`[data-testid="source-row-${SHEET.fileId}"]`);
    // The panel's runner chunk loads lazily: a cold transform can take seconds.
    const refresh = await waitFor(
      () =>
        [...(rowOf()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
          (b) => b.textContent?.trim() === 'Refresh' && !b.disabled,
        ),
      'the Sheet row Refresh button',
    );
    expect(rowOf()?.querySelector('[role="alert"]')).toBeNull();

    await act(async () => refresh.click());
    const alert = await waitFor(
      () => rowOf()?.querySelector('[role="alert"]'),
      'the row error in a live region',
    );
    expect(alert.textContent).toMatch(/^Permission needed: /);
    expect(alert.textContent).not.toContain('raw Google reply');
    expect(rowOf()?.textContent).toContain('Permission needed');
    expect(onErrorMessage).toHaveBeenLastCalledWith(alert.textContent);
  }, 30_000);
});
