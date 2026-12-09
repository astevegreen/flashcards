// @vitest-environment happy-dom
// The empty Dictionary tab installs the dictionaries for the languages in use in one tap, instead
// of only pointing to Settings: a Korean collection is offered KRDict and the Hanja dictionary
// (not Japanese packs, optional packs or stroke data), and an install switches the tab to the
// installed dictionary.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import type {
  DictionaryService,
  InstalledPackInfo,
  PackCatalogEntry,
  PackManager,
} from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DictionaryPanel } from '../src/dictionary/DictionaryPanel.tsx';
import {
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';

function entry(
  id: string,
  kind: 'dictionary' | 'strokes',
  language: string,
  extra: Partial<PackCatalogEntry> = {},
): PackCatalogEntry {
  return {
    id,
    kind,
    language,
    name: `Pack ${id}`,
    description: '',
    version: '1',
    entry_count: 54_870,
    compressed_bytes: 8_283_750,
    url: `https://packs.example.test/${id}.json.gz`,
    sha256: '0'.repeat(64),
    license: { name: 'test', url: 'https://example.test/license' },
    attribution: 'test',
    source_url: 'https://example.test',
    ...extra,
  } as unknown as PackCatalogEntry;
}

const CATALOG = [
  entry('dict-hanja-unihan', 'dictionary', 'ko'),
  entry('dict-krdict', 'dictionary', 'ko'),
  entry('dict-kaikki-ko', 'dictionary', 'ko', { optional: true }),
  entry('dict-jmdict', 'dictionary', 'ja'),
  entry('strokes-zh', 'strokes', 'zh-Hans'),
];

const KRDICT_INSTALLED: InstalledPackInfo = {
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
} as InstalledPackInfo;

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

function koreanDeck(): FlashEvent[] {
  const f = createEventFactory('dev-q', 0, createHlcState('dev-q', Date.UTC(2026, 11, 4)));
  return [
    f.create('DeckCreated', {
      deck_id: 'ko-deck',
      name: 'Korean words',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
    }),
  ];
}

async function mountPanel() {
  let installed: InstalledPackInfo[] = [];
  const installPackFromCatalog = vi.fn(async (e: PackCatalogEntry) => {
    installed = [KRDICT_INSTALLED];
    return { ...KRDICT_INSTALLED, id: e.id } as InstalledPackInfo;
  });
  const manager = {
    getCatalogUrl: () => 'https://packs.example.test/packs.json',
    fetchCatalog: async () => ({ schema_version: 1, packs: CATALOG }),
    installPackFromCatalog,
  } as unknown as PackManager;
  const service = {
    listInstalledDictionaryPacks: async () => installed,
    getBrowseSummary: async () => ({
      packId: 'dict-krdict',
      total: 3,
      initials: [{ key: 'ㄱ', count: 3 }],
      levels: [],
      pos: [],
      topics: [],
      grades: [],
    }),
    search: async () => [],
    lookupCharacter: async () => [],
    browse: async () => ({ entries: [] }),
  } as unknown as DictionaryService;
  const platform = createTestPlatform(undefined, {
    getDictionaryService: async () => service,
    getPackManager: async () => manager,
  });
  mounted = await mountWithApp(<DictionaryPanel onOpenSettings={() => undefined} />, {
    platform,
    initialEvents: koreanDeck(),
  });
  return { m: mounted, installPackFromCatalog };
}

const byTestId = (m: Mounted, id: string) =>
  m.container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe('Dictionary empty state quick install', () => {
  it('sends the "more dictionaries" button to the Languages section of Settings', async () => {
    sessionStorage.clear();
    const { m } = await mountPanel();
    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'dict-go-settings-btn')).not.toBeNull();
    });
    await act(async () => {
      must(byTestId(m, 'dict-go-settings-btn')).click();
    });
    expect(sessionStorage.getItem('flash:settings:jump')).toBe('languages');
    sessionStorage.clear();
  });

  it('offers the Korean dictionaries in one tap and switches to the installed one', async () => {
    const { m, installPackFromCatalog } = await mountPanel();
    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'dict-quick-install')).not.toBeNull();
    });
    const offered = [...m.container.querySelectorAll('[data-testid^="dict-quick-install-"]')].map(
      (b) => b.getAttribute('data-testid'),
    );
    expect(offered).toEqual([
      'dict-quick-install-dict-hanja-unihan',
      'dict-quick-install-dict-krdict',
    ]);
    expect(must(byTestId(m, 'dict-quick-install')).textContent).toContain('7.9 MB');
    // Korean words in the card keep whole at a line end (no mid-word split).
    expect(must(byTestId(m, 'dict-quick-install')).querySelectorAll('.break-keep')).toHaveLength(2);
    // The full pack manager stays one tap away.
    expect(byTestId(m, 'dict-go-settings-btn')).not.toBeNull();

    await act(async () => {
      must(byTestId(m, 'dict-quick-install-dict-krdict')).click();
    });
    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'dict-empty-packs')).toBeNull();
      expect(m.container.textContent).toContain('ㄱ');
    });
    expect(installPackFromCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'dict-krdict' }),
      expect.any(Function),
    );
  });
});
