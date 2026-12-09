// @vitest-environment happy-dom
// The 5 Dec 2026 Settings / Decks reorganization: Settings' card order (linked sources, folders and
// one Backups card moved in, About last), Create New Deck inside Decks' Import / Export / Create
// panel (and the empty collection's way to it), and the device's own language hidden in Languages.
import { BUILTIN_NOTE_TYPE_IDS, buildDeckFolderSavedPayload } from '@flash/core';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguagesCard } from '../src/components/LanguagesCard.tsx';
import {
  ADVANCED_FEATURES_KEY,
  resetAdvancedFeaturesCache,
} from '../src/library/advancedFeatures.ts';
import { FOLDERS_EXPLAINER } from '../src/library/folderExplainer.ts';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { SettingsScreen } from '../src/screens/SettingsScreen.tsx';
import { deviceLanguageCode } from '../src/state/deviceLanguage.ts';
import { useActiveLanguages } from '../src/state/useActiveLanguages.ts';
import { deckEvents } from './helpers/answer-view.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  sampleEvents,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
beforeEach(() => {
  localStorage.clear();
  resetAdvancedFeaturesCache();
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
  resetAdvancedFeaturesCache();
});

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 4_000, interval: 20 },
  );

const koDeck = () =>
  deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [{ word: '사과', meaning: 'apple' }]);

/** Where each test id first appears in document order. */
function order(m: Mounted, ids: readonly string[]): number[] {
  const all = [...m.container.querySelectorAll('[data-testid]')].map((el) =>
    el.getAttribute('data-testid'),
  );
  return ids.map((id) => all.indexOf(id));
}

describe('Settings order', () => {
  it('runs Study, Appearance, Sync, Languages & audio, Your data, Advanced, About', async () => {
    localStorage.setItem(ADVANCED_FEATURES_KEY, '1');
    // An empty backup store, so the automatic backups panel renders.
    const storage = Object.assign(createMemoryStorage(), {
      openBackupStore: async () => ({
        list: async () => [],
        put: async () => {},
        getBytes: async () => undefined,
        delete: async () => {},
      }),
    });
    mounted = await mountWithApp(<SettingsScreen onOpenImportExport={() => {}} />, {
      platform: createTestPlatform(storage),
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await settle(() => {
      for (const id of ['sources-panel', 'deck-organization-panel', 'backups-panel']) {
        expect(byTestId(m, id), id).not.toBeNull();
      }
      expect(byTestId(m, 'about-legal-toggle')).not.toBeNull();
      expect(byTestId(m, 'check-panel')).not.toBeNull();
    });
    await click(byTestId(m, 'about-legal-toggle'));
    await settle(() => expect(byTestId(m, 'about-licenses-card')).not.toBeNull());
    const ids = [
      'deck-organization-panel',
      'theme-card',
      'cloud-sync-card',
      'languages-card',
      'audio-tts-card',
      'backups-card',
      'sources-panel',
      'advanced-features-switch',
      'check-panel',
      'device-id-value',
      'about-licenses-card',
    ];
    const at = order(m, ids);
    for (const [i, id] of ids.entries()) expect(at[i], id).toBeGreaterThanOrEqual(0);
    expect([...at].sort((a, b) => a - b)).toEqual(at);

    // One Backups card holds the manual .flashpkg backup and the automatic snapshots.
    const backups = must(byTestId(m, 'backups-card'));
    expect(backups.querySelector('[data-testid="settings-open-import-export-btn"]')).not.toBeNull();
    expect(backups.querySelector('[data-testid="backups-panel"]')).not.toBeNull();
    // About & legal (collapsed by default) is the very last section.
    const section = m.container.querySelector('section');
    expect(must(section).lastElementChild?.getAttribute('data-testid')).toBe('about-legal');
  });

  it('explains folders where they are managed', async () => {
    mounted = await mountWithApp(<SettingsScreen />, { initialEvents: koDeck() });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'folders-settings-explainer')).not.toBeNull());
    expect(byTestId(m, 'folders-settings-explainer')?.textContent).toContain(
      'Tags label individual cards across decks.',
    );
    await click(byTestId(m, 'toggle-deck-organization-btn'));
    expect(byTestId(m, 'new-folder-name')).not.toBeNull();
  });
});

describe('Decks: Create in the Import / Export / Create panel', () => {
  it('an empty collection points to Create, and creating a deck lists it', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, { initialEvents: [] });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'create-first-deck-btn')).not.toBeNull());
    expect(byTestId(m, 'import-export-btn')?.textContent).toBe('Import / Export / Create');
    // The old standalone card is gone.
    expect(m.container.textContent).not.toContain('Create New Deck');

    await click(byTestId(m, 'create-first-deck-btn'));
    await settle(() => expect(byTestId(m, 'create-deck-form')).not.toBeNull());
    expect(byTestId(m, 'import-export-tab-create')?.getAttribute('aria-selected')).toBe('true');
    expect(byTestId(m, 'library-empty')).toBeNull();

    await typeInto(must(byTestId<HTMLInputElement>(m, 'create-deck-name')), 'TOPIK Verbs');
    await click(byTestId(m, 'create-deck-btn'));
    await settle(() =>
      expect(byTestId(m, 'library-status')?.textContent).toBe('Created deck "TOPIK Verbs".'),
    );
    const decks = [...m.app().state.decks.values()];
    expect(decks.map((d) => d.name)).toEqual(['TOPIK Verbs']);
    expect(byTestId(m, `deck-row-${must(decks[0]).id}`)).not.toBeNull();
  });

  it('moves between Import, Export and Create with the arrow keys', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: koDeck(),
    });
    const m = mounted;
    await click(byTestId(m, 'import-export-btn'));
    await settle(() => expect(byTestId(m, 'import-export-tab-import')).not.toBeNull());
    const tab = (id: string) => must(byTestId(m, `import-export-tab-${id}`));
    const press = async (key: string) =>
      act(async () => {
        tab('import').parentElement?.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true }),
        );
      });
    await press('ArrowLeft');
    expect(tab('create').getAttribute('aria-selected')).toBe('true');
    await press('ArrowRight');
    expect(tab('import').getAttribute('aria-selected')).toBe('true');
    await press('End');
    expect(tab('create').getAttribute('aria-selected')).toBe('true');
    await press('Home');
    expect(tab('import').getAttribute('aria-selected')).toBe('true');
  });

  it('no longer holds folders or linked sources, and explains folder sections', async () => {
    localStorage.setItem(ADVANCED_FEATURES_KEY, '1');
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: koDeck(),
    });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'deck-row-reset-deck')).not.toBeNull());
    expect(byTestId(m, 'deck-organization-panel')).toBeNull();
    expect(byTestId(m, 'sources-panel')).toBeNull();
    expect(byTestId(m, 'folders-explainer')).toBeNull();

    // A folder makes the list sectioned, with the explainer above the sections.
    await act(async () => {
      const f = m.app().getEventFactory();
      const now = Date.now();
      m.app().emitEvents([
        f.create('DeckFolderSaved', must(buildDeckFolderSavedPayload('folder-1', 'Korean')), now),
        f.create('DeckGroupingChanged', { deck_id: 'reset-deck', folder_id: 'folder-1' }, now),
      ]);
    });
    await settle(() => expect(byTestId(m, 'folder-section-folder-1')).not.toBeNull());
    expect(byTestId(m, 'folders-explainer')?.textContent).toBe(FOLDERS_EXPLAINER);
    expect(byTestId(m, 'study-folder-folder-1')).not.toBeNull();
  });
});

function LanguagesProbe({ device }: Readonly<{ device: string | undefined }>) {
  const active = useActiveLanguages();
  return <LanguagesCard active={active} deviceLanguage={device} />;
}

describe('Languages: the device language', () => {
  it('maps navigator.language to a supported code', () => {
    expect(deviceLanguageCode('en-GB')).toBe('en');
    expect(deviceLanguageCode('ko-KR')).toBe('ko');
    expect(deviceLanguageCode('zh-CN')).toBe('zh-Hans');
    expect(deviceLanguageCode('ja')).toBe('ja');
    expect(deviceLanguageCode('fr-FR')).toBeUndefined();
    expect(deviceLanguageCode('')).toBeUndefined();
  });

  it('hides the device language without decks, and shows it once ticked so it can be unticked', async () => {
    mounted = await mountWithApp(<LanguagesProbe device="en" />, { initialEvents: koDeck() });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'language-toggle-ko')).not.toBeNull());
    expect(byTestId(m, 'language-toggle-en')).toBeNull();
    expect(byTestId(m, 'language-toggle-ja')).not.toBeNull();

    await act(async () => m.app().updatePreferences({ languages: { en: true } }));
    await settle(() => expect(byTestId(m, 'language-toggle-en')).not.toBeNull());
    const en = must(byTestId<HTMLInputElement>(m, 'language-toggle-en'));
    expect(en.checked).toBe(true);
    await click(en);
    await settle(() => expect(byTestId(m, 'language-toggle-en')).toBeNull());
  });

  it('shows the device language when it has decks', async () => {
    mounted = await mountWithApp(<LanguagesProbe device="ko" />, { initialEvents: koDeck() });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'language-toggle-ko')).not.toBeNull());
    // Locked, but not `disabled` (a greyed tick reads as broken); the reason describes it.
    const ko = must(byTestId<HTMLInputElement>(m, 'language-toggle-ko'));
    expect(ko.disabled).toBe(false);
    expect(ko.getAttribute('aria-disabled')).toBe('true');
    const reason = must(ko.getAttribute('aria-describedby'));
    expect(m.container.querySelector(`#${reason}`)?.textContent).toBe('has 1 deck');
    await click(ko);
    await flush();
    expect(ko.checked).toBe(true);
    expect(m.app().state.preferences.languages?.['ko']).toBeUndefined();
    expect(byTestId(m, 'language-toggle-en')).not.toBeNull();
  });
});
