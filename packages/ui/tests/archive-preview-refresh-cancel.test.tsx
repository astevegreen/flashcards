// @vitest-environment happy-dom
// A manual refresh (a row's Refresh, or Refresh Sources) whose package update the user cancels on
// the archive preview isn't a failure: the row keeps its last status, and the status line (not
// the error line) says it was not updated.
import type { Auth, LinkedGoogleDriveFileSource, PlatformServices } from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Relative path: the real Drive client (no workspace export), driven by a fake Drive API.
import { WebGoogleSourcesClient } from '../../platform-web/src/sources/google-sheets-docs.ts';
import { SourcesPanel } from '../src/components/SourcesPanel.tsx';
import type * as LaunchCheck from '../src/sources/launchSourceCheck.ts';
import { loadSourcesRegistry } from '../src/sources/sourcesRegistry.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';
import { activeWords, packageBytes } from './helpers/package-versions.ts';

const FILE = { id: 'pkg-1', name: 'words.flashpkg', mimeType: 'application/octet-stream' };

/**
 * The app's launch source check is a background run with no one to ask, so it rightly records a
 * held update as an error. Left to its 50 ms timer and lazy import, a slow run (coverage on CI)
 * could start after v2 is served and overwrite the row these tests check. The real check still
 * runs; the tests wait for it to finish before linking.
 */
const launchChecks = vi.hoisted(() => [] as Promise<void>[]);
vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) => {
  const real = await importOriginal<typeof LaunchCheck>();
  return {
    ...real,
    runLaunchSourceCheck: (ctx: Parameters<typeof real.runLaunchSourceCheck>[0]) => {
      const run = real.runLaunchSourceCheck(ctx);
      launchChecks.push(run);
      return run;
    },
  };
});

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

/** A Drive v3 `files.get` serving one package file, whose bytes the test can swap. */
function fakeDrive() {
  let bytes = packageBytes(['k1', 'k2', 'k3'], '1.0.0');
  let version = 1;
  const fetchImpl = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith(`/${FILE.id}`)) return new Response('missing', { status: 404 });
    if (url.searchParams.get('alt') === 'media') return new Response(new Uint8Array(bytes));
    return Response.json({
      id: FILE.id,
      name: FILE.name,
      mimeType: FILE.mimeType,
      size: String(bytes.byteLength),
      md5Checksum: `md5-v${version}`,
    });
  });
  return {
    fetchImpl,
    serveV2: () => {
      bytes = packageBytes(['k1', 'k4'], '2.0.0');
      version = 2;
    },
  };
}

const dialogEl = () =>
  document.querySelector<HTMLDialogElement>('[data-testid="archive-preview-dialog"]');

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  return must(
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text),
    `button "${text}"`,
  );
}

async function waitFor<T>(find: () => T | null | undefined, what: string): Promise<T> {
  for (let i = 0; i < 150; i += 1) {
    const found = find();
    if (found) return found;
    await flush(1);
  }
  return must(find(), what);
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
  await flush(8);
}

/** The panel with words.flashpkg v1 linked from Drive (synced), then v2 (drops k2, k3) served. */
async function mountLinkedAtV1() {
  const drive = fakeDrive();
  const auth = {
    isConfigured: () => true,
    isConnected: async () => true,
    getValidAccessToken: async () => 'tok',
  } as unknown as Auth;
  const client = new WebGoogleSourcesClient({
    auth,
    fetchImpl: drive.fetchImpl,
    sleep: async () => {},
  });
  const platform = createTestPlatform(createMemoryStorage(), {
    googleOAuthConfigured: true,
    googlePickerConfigured: true,
    getGoogleAuth: async () => auth,
    getGooglePicker: async () => ({ pickDriveFiles: async () => [FILE] }) as never,
    getGoogleSourcesClient: async () => client,
  } as Partial<PlatformServices>);
  const onStatus = vi.fn();
  const onError = vi.fn();
  mounted = await mountWithApp(
    <SourcesPanel onStatusMessage={onStatus} onErrorMessage={onError} />,
    { platform },
  );
  await flush(6);
  const m = mounted;
  // Let the launch check finish (nothing is linked yet, so it changes nothing).
  await waitFor(() => (launchChecks.length > 0 ? true : null), 'the launch source check');
  await Promise.all(launchChecks.splice(0));

  const linkBtn = await waitFor(
    () =>
      m.container.querySelector<HTMLButtonElement>(
        '[data-testid="link-google-source-btn"]:not([disabled])',
      ),
    'Link from Google Drive',
  );
  await click(linkBtn);
  await click(
    await waitFor(
      () => m.container.querySelector<HTMLButtonElement>('[data-testid="gdrive-package-link-btn"]'),
      'the package link step',
    ),
  );
  await waitFor(() => (activeWords(m.app().state).length === 3 ? true : null), 'the first import');
  const savedRow = async (): Promise<LinkedGoogleDriveFileSource> =>
    must((await loadSourcesRegistry(platform, m.app().state)).googleDriveFiles?.[0], 'the row');
  const linked = await savedRow();
  expect(linked.lastStatus).toBe('synced');
  drive.serveV2();
  onStatus.mockClear();
  onError.mockClear();
  return { m, onStatus, onError, savedRow, syncedAt: linked.lastSyncedAt };
}

/** Says Cancel on the archive preview that `trigger` opens. */
async function cancelPreview(trigger: HTMLButtonElement): Promise<void> {
  await click(trigger);
  const dialog = await waitFor(dialogEl, 'archive preview dialog');
  expect(dialog.textContent).toContain('Archive 2 notes?');
  await click(buttonByText(dialog, 'Cancel'));
  expect(dialogEl()).toBeNull();
}

const NOT_UPDATED =
  /^Not updated: you cancelled the update of "Words", which would archive 2 notes\.$/;

describe('Cancel on the archive preview during a manual refresh', () => {
  it("a row's Refresh keeps the row's last status and says so in the status line", async () => {
    const { m, onStatus, onError, savedRow, syncedAt } = await mountLinkedAtV1();
    const refresh = must(
      m.container.querySelector<HTMLButtonElement>(`[data-testid="gdrive-refresh-${FILE.id}"]`),
    );
    await cancelPreview(refresh);
    await waitFor(() => (onStatus.mock.calls.length > 0 ? true : null), 'the status line');

    expect(onStatus).toHaveBeenLastCalledWith(expect.stringMatching(NOT_UPDATED));
    expect(onError.mock.calls.filter(([msg]) => msg !== null)).toEqual([]);
    const row = await savedRow();
    expect(row.lastStatus).toBe('synced');
    expect(row.lastError).toBeUndefined();
    expect(row.lastSyncedAt).toBe(syncedAt);
    expect(row.version).toBe('1.0.0');
    expect(activeWords(m.app().state)).toEqual(['k1', 'k2', 'k3']);
    const rowEl = must(m.container.querySelector(`[data-testid="gdrive-source-row-${FILE.id}"]`));
    expect(rowEl.textContent).not.toMatch(/cancelled/);
  }, 20_000);

  it('Refresh Sources keeps the row and names the cancelled update in the status line', async () => {
    const { m, onStatus, onError, savedRow } = await mountLinkedAtV1();
    const refreshAll = must(
      m.container.querySelector<HTMLButtonElement>('[data-testid="refresh-sources-btn"]'),
    );
    await cancelPreview(refreshAll);
    await waitFor(() => (onStatus.mock.calls.length > 0 ? true : null), 'the status line');

    const status = String(onStatus.mock.calls.at(-1)?.[0]);
    expect(status).toMatch(/^The other linked sources are up to date\. Not updated: you cancelled/);
    expect(onError.mock.calls.filter(([msg]) => msg !== null)).toEqual([]);
    const row = await savedRow();
    expect(row.lastStatus).toBe('synced');
    expect(row.lastError).toBeUndefined();
    expect(activeWords(m.app().state)).toEqual(['k1', 'k2', 'k3']);
  }, 20_000);
});
