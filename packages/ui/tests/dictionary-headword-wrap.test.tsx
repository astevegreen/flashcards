// @vitest-environment happy-dom
/**
 * A Korean headword never breaks mid-word beside the Details / Add buttons (split view at about
 * 1024 px): `break-keep` on the headline, and the headline column wraps above the buttons.
 */
import type {
  DictionaryEntry,
  DictionaryPackId,
  DictionaryService,
  InstalledPackInfo,
} from '@flash/platform';
import { afterEach, describe, expect, it } from 'vitest';
import { DictionaryPanel } from '../src/dictionary/DictionaryPanel.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';

const ENTRY: DictionaryEntry = {
  id: 'dict-krdict:한국어',
  packId: 'dict-krdict' as DictionaryPackId,
  headword: '한국어',
  readings: [],
  meanings: ['Korean language'],
  searchTokens: [],
};

const PACK: InstalledPackInfo = {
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

const dictionary = {
  listInstalledDictionaryPacks: async () => [PACK],
  getBrowseSummary: async (packId: DictionaryPackId) => ({
    packId,
    total: 0,
    initials: [],
    levels: [],
    pos: [],
    topics: [],
    grades: [],
  }),
  search: async () => [ENTRY],
  lookupCharacter: async () => [],
  browse: async () => ({ entries: [] }),
} as unknown as DictionaryService;

let mounted: Mounted | undefined;

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

describe('dictionary headword wrapping', () => {
  it('keeps 한국어 whole and lets its column wrap above the buttons', async () => {
    mounted = await mountWithApp(<DictionaryPanel initialQuery="word" />, {
      platform: createTestPlatform(createMemoryStorage(), {
        getDictionaryService: async () => dictionary,
      }),
      initialEvents: sampleEvents(),
    });
    const root = must(mounted, 'a mounted panel').container;
    const row = await waitForEntry(() => root.querySelector('[data-testid="dict-entry-한국어"]'));
    const headword = [...row.querySelectorAll('span')].find((s) => s.textContent === '한국어');
    expect(headword?.className).toContain('break-keep');
    // The headline's column has a wrap basis, so a narrow split pane moves it above the buttons.
    expect(headword?.closest('.flex-1')?.className).toContain('basis-40');
  });
});

async function waitForEntry<T extends Element>(find: () => T | null): Promise<T> {
  for (let i = 0; i < 50; i++) {
    await flush();
    const found = find();
    if (found) return found;
  }
  throw new Error('the entry never rendered');
}
