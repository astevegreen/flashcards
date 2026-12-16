// @vitest-environment happy-dom
import { BUILTIN_NOTE_TYPE_IDS } from '@flash/core';
import type { InstalledPackInfo, PackCatalog, PackManager } from '@flash/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PackManagerPanel } from '../src/packs/PackManagerPanel.tsx';
import { deckEvents } from './helpers/answer-view.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('PackManagerPanel Load Catalog feedback', () => {
  it('explains when all packs for active languages are already installed and up to date', async () => {
    let customUrl: string | undefined = 'https://packs.example.test/packs.json';
    const catalog: PackCatalog = {
      format_version: 1,
      name: 'Test Catalog',
      updated_at: '2026-12-13T00:00:00Z',
      packs: [
        {
          id: 'dict-krdict',
          kind: 'dictionary',
          language: 'ko',
          name: 'KRDict Korean',
          description: 'Korean dictionary',
          version: '1.0.0',
          url: 'https://packs.example.test/krdict.json.gz',
          sha256: '0'.repeat(64),
          compressed_bytes: 1024,
          uncompressed_bytes: 2048,
          entry_count: 100,
          license_name: 'CC BY-SA 2.0 KR',
          license_url: 'https://creativecommons.org/licenses/by-sa/2.0/kr/',
          attribution: 'NIKL',
          source_url: 'https://krdict.korean.go.kr/',
        },
        {
          id: 'dict-jmdict',
          kind: 'dictionary',
          language: 'ja',
          name: 'JMdict Japanese',
          description: 'Japanese dictionary',
          version: '1.0.0',
          url: 'https://packs.example.test/jmdict.json.gz',
          sha256: '1'.repeat(64),
          compressed_bytes: 1024,
          uncompressed_bytes: 2048,
          entry_count: 100,
          license_name: 'CC BY-SA 4.0',
          license_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
          attribution: 'EDRDG',
          source_url: 'https://www.edrdg.org/',
        },
      ],
    };
    const installed: InstalledPackInfo[] = [
      {
        id: 'dict-krdict',
        kind: 'dictionary',
        language: 'ko',
        name: 'KRDict Korean',
        version: '1.0.0',
        installedAt: 1,
        byteSize: 2048,
        entryCount: 100,
        licenseName: 'CC BY-SA 2.0 KR',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/kr/',
        attribution: 'NIKL',
        sourceUrl: 'https://krdict.korean.go.kr/',
      },
    ];
    const firstInstalled = installed[0];
    if (!firstInstalled) throw new Error('missing fixture pack');
    const mgr: PackManager = {
      getCatalogUrl: () => customUrl,
      setCustomCatalogUrl: async (url) => {
        customUrl = url ?? 'https://packs.example.test/packs.json';
      },
      fetchCatalog: async () => catalog,
      listInstalledPacks: async () => installed,
      installPackFromCatalog: async () => firstInstalled,
      installPackFromUrl: async () => firstInstalled,
      installPackFromBytes: async () => firstInstalled,
      removePack: async () => {},
      getStorageUsageBytes: async () => 2048,
    };

    const platform = createTestPlatform(createMemoryStorage(), {
      getPackManager: async () => mgr,
    });
    mounted = await mountWithApp(<PackManagerPanel />, {
      platform,
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [
        { word: '사과', meaning: 'apple' },
      ]),
    });
    const m = mounted;
    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'pack-row-dict-krdict')).not.toBeNull();
    });

    const form = must(m.container.querySelector('form'));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(async () => {
      await flush(1);
      const text = byTestId(m, 'pack-manager-status')?.textContent ?? '';
      expect(text).toContain(
        'Catalog checked: all 1 pack(s) for your languages are already installed and up to date.',
      );
      expect(text).toContain('1 pack(s) for other languages are hidden');
    });
  });
});
