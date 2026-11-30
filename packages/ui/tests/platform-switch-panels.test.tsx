// @vitest-environment happy-dom
// The dictionary and draw-lookup panels reset during render when the platform under them changes
// (follow-ups #158): a platform with a service shows neither the old platform's packs nor the
// "no dictionaries" screen while its own packs load, a platform without one empties at once, and
// the same holds for the handwriting recognizer.
import type {
  DictionaryService,
  HandwritingRecognizer,
  InstalledPackInfo,
  PlatformServices,
} from '@flash/platform';
import { act, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DictionaryPanel } from '../src/dictionary/DictionaryPanel.tsx';
import { DrawLookupPanel } from '../src/drawing/DrawLookupPanel.tsx';
import { AppProvider } from '../src/state/AppContext.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  testMeta,
} from './helpers/app-harness.tsx';

/** Records each committed markup, before passive effects run. */
function Commits({
  children,
  record,
}: Readonly<{ children: ReactNode; record: (html: string) => void }>) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => record(ref.current?.innerHTML ?? ''));
  return <div ref={ref}>{children}</div>;
}

interface Switchable {
  container: HTMLElement;
  commits: string[];
  /** Renders the same panel on `platform`, recording the commits from here on. */
  switchTo: (platform: PlatformServices) => Promise<void>;
}

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

async function mountSwitchable(ui: ReactNode, platform: PlatformServices): Promise<Switchable> {
  const commits: string[] = [];
  const record = (html: string) => {
    commits.push(html);
  };
  const el = document.createElement('div');
  document.body.appendChild(el);
  container = el;
  const r = createRoot(el);
  root = r;
  const render = (p: PlatformServices) =>
    r.render(
      <AppProvider platform={p} initialMeta={testMeta()}>
        <Commits record={record}>{ui}</Commits>
      </AppProvider>,
    );
  await act(async () => render(platform));
  await flush();
  return {
    container: el,
    commits,
    switchTo: async (p) => {
      commits.length = 0;
      await act(async () => render(p));
    },
  };
}

/** The browse-home button of the installed pack: its packs loaded and show. */
const PACK_HOME = 'dict-browse-dict-krdict-all';

const byId = (el: HTMLElement, id: string) => el.querySelector(`[data-testid="${id}"]`);

const pack: InstalledPackInfo = {
  id: 'dict-krdict',
  kind: 'dictionary',
  name: 'KRDict',
  version: '1',
  language: 'ko',
  entryCount: 1,
  byteSize: 1,
  installedAt: 0,
  licenseName: 'test',
  licenseUrl: 'https://example.test/license',
  attribution: 'test',
  sourceUrl: 'https://example.test',
};

/** A dictionary service whose installed-pack list resolves when the test says so. */
function controlledService() {
  let resolve!: (packs: InstalledPackInfo[]) => void;
  const packs = new Promise<InstalledPackInfo[]>((r) => {
    resolve = r;
  });
  const service = {
    listInstalledDictionaryPacks: () => packs,
    getBrowseSummary: async () => ({
      packId: 'dict-krdict',
      total: 3,
      initials: [{ key: 'ㅋ', count: 3 }],
      levels: [],
      pos: [],
      topics: [],
      grades: [],
    }),
    search: async () => [],
    lookupCharacter: async () => [],
    browse: async () => ({ entries: [] }),
  } as unknown as DictionaryService;
  return { service, resolve: (list: InstalledPackInfo[]) => resolve(list) };
}

const withService = (service: DictionaryService) =>
  createTestPlatform(createMemoryStorage(), { getDictionaryService: async () => service });

describe('DictionaryPanel on a new platform', () => {
  it('does not show "no dictionaries" while a new service loads its packs', async () => {
    const view = await mountSwitchable(<DictionaryPanel />, createTestPlatform());
    expect(byId(view.container, 'dict-empty-packs')).not.toBeNull();

    const dict = controlledService();
    await view.switchTo(withService(dict.service));
    expect(view.commits.length).toBeGreaterThan(0);
    for (const html of view.commits) expect(html).not.toContain('data-testid="dict-empty-packs"');

    await act(async () => dict.resolve([pack]));
    await vi.waitFor(async () => {
      await flush(1);
      expect(byId(view.container, PACK_HOME)).not.toBeNull();
    });
    expect(byId(view.container, 'dict-empty-packs')).toBeNull();
  });

  it('drops the old packs in the same render a platform without a service arrives', async () => {
    const dict = controlledService();
    const view = await mountSwitchable(<DictionaryPanel />, withService(dict.service));
    await act(async () => dict.resolve([pack]));
    await vi.waitFor(async () => {
      await flush(1);
      expect(byId(view.container, PACK_HOME)).not.toBeNull();
    });

    await view.switchTo(createTestPlatform());
    const first = view.commits[0] ?? '';
    expect(first).toContain('data-testid="dict-empty-packs"');
    expect(first).not.toContain(PACK_HOME);
  });

  it('drops the old packs while another service loads, and shows "no dictionaries" when it has none', async () => {
    const a = controlledService();
    const view = await mountSwitchable(<DictionaryPanel />, withService(a.service));
    await act(async () => a.resolve([pack]));
    await vi.waitFor(async () => {
      await flush(1);
      expect(byId(view.container, PACK_HOME)).not.toBeNull();
    });

    const b = controlledService();
    await view.switchTo(withService(b.service));
    for (const html of view.commits) {
      expect(html).not.toContain(PACK_HOME);
      expect(html).not.toContain('data-testid="dict-empty-packs"');
    }

    await act(async () => b.resolve([]));
    await flush();
    expect(byId(view.container, 'dict-empty-packs')).not.toBeNull();
  });
});

describe('DrawLookupPanel on a new platform', () => {
  const recognizer = (ready: Promise<boolean>): HandwritingRecognizer => ({
    id: 'test',
    isNative: false,
    isReady: () => ready,
    recognize: async () => [],
  });

  it('shows the stroke-pack notice at once on a platform without a recognizer', async () => {
    const view = await mountSwitchable(
      <DrawLookupPanel />,
      createTestPlatform(undefined, {
        getHandwritingRecognizer: async () => recognizer(Promise.resolve(true)),
      }),
    );
    await flush();
    expect(byId(view.container, 'draw-lookup-no-index')).toBeNull();

    await view.switchTo(createTestPlatform());
    expect(view.commits[0]).toContain('data-testid="draw-lookup-no-index"');
  });

  it('hides the stroke-pack notice while a new recognizer checks it is ready', async () => {
    const view = await mountSwitchable(<DrawLookupPanel />, createTestPlatform());
    expect(byId(view.container, 'draw-lookup-no-index')).not.toBeNull();

    let ready!: (value: boolean) => void;
    const pending = new Promise<boolean>((r) => {
      ready = r;
    });
    await view.switchTo(
      createTestPlatform(undefined, { getHandwritingRecognizer: async () => recognizer(pending) }),
    );
    for (const html of view.commits)
      expect(html).not.toContain('data-testid="draw-lookup-no-index"');

    await act(async () => ready(true));
    await flush();
    expect(byId(view.container, 'draw-lookup-no-index')).toBeNull();
  });
});
