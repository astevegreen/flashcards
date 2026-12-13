// @vitest-environment happy-dom
// The "Advanced features" switch: what auto-turns it on, and that Decks hides courses, lesson
// pages and the layout builders (and Settings shows the switch and linked sources) until it is on.
import { BUILTIN_LAYOUTS, BUILTIN_NOTE_TYPE_IDS } from '@flash/core';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADVANCED_FEATURES_KEY,
  collectionUsesAdvancedFeatures,
  resetAdvancedFeaturesCache,
} from '../src/library/advancedFeatures.ts';
import { DeckOrganizationPanel } from '../src/library/DeckOrganizationPanel.tsx';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { SettingsScreen } from '../src/screens/SettingsScreen.tsx';
import { DECK, deckEvents } from './helpers/answer-view.tsx';
import {
  flush,
  mountWithApp,
  must,
  sampleEvents,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

type Detect = Parameters<typeof collectionUsesAdvancedFeatures>[0];

const empty = (): Detect => ({
  courses: new Map(),
  pages: new Map(),
  decks: new Map(),
  deckFsrsParams: new Map(),
  layouts: new Map(),
});

const builtin = BUILTIN_LAYOUTS[0] as NonNullable<ReturnType<Detect['layouts']['get']>>;
const deckOf = (source?: { kind: string }) =>
  ({ id: 'd', source }) as unknown as ReturnType<Detect['decks']['get']> & object;

describe('collectionUsesAdvancedFeatures', () => {
  it('is false for a plain collection (built-in layouts, native decks, default weights)', () => {
    const state = empty();
    state.layouts.set(builtin.id, builtin);
    state.decks.set('a', deckOf());
    state.decks.set('b', deckOf({ kind: 'native' }));
    state.deckFsrsParams.set('a', [
      { params_version: 0, effective_from: 0, params: { request_retention: 0.9 } },
    ]);
    expect(collectionUsesAdvancedFeatures(state)).toBe(false);
  });

  it('is true for a course, a lesson page, a linked or subscribed deck', () => {
    const withCourse = empty();
    withCourse.courses.set('c', {} as never);
    expect(collectionUsesAdvancedFeatures(withCourse)).toBe(true);

    const withPage = empty();
    withPage.pages.set('p', {} as never);
    expect(collectionUsesAdvancedFeatures(withPage)).toBe(true);

    for (const kind of ['google_sheets', 'local_file', 'package', 'package_url']) {
      const linked = empty();
      linked.decks.set('d', deckOf({ kind }));
      expect(collectionUsesAdvancedFeatures(linked)).toBe(true);
    }
  });

  it('is true for optimizer-fitted weights', () => {
    const state = empty();
    state.deckFsrsParams.set('a', [
      { params_version: 1, effective_from: 1, params: { request_retention: 0.9, w: [1, 2, 3] } },
    ]);
    expect(collectionUsesAdvancedFeatures(state)).toBe(true);
  });

  it('is true for a custom layout, a ruby display or an optional-card rule', () => {
    const custom = empty();
    custom.layouts.set('x', { ...builtin, id: 'layout:custom:t:typed:1' });
    expect(collectionUsesAdvancedFeatures(custom)).toBe(true);

    const ruby = empty();
    ruby.layouts.set(builtin.id, { ...builtin, ruby_display: 'readings' });
    expect(collectionUsesAdvancedFeatures(ruby)).toBe(true);

    const optional = empty();
    optional.layouts.set(builtin.id, { ...builtin, required_field: 'meaning' });
    expect(collectionUsesAdvancedFeatures(optional)).toBe(true);
  });
});

let mounted: Mounted | undefined;
beforeEach(() => {
  localStorage.clear();
  resetAdvancedFeaturesCache();
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
  localStorage.clear();
  resetAdvancedFeaturesCache();
});

// Linked sources moved to Settings (5 Dec 2026); Decks never shows them.
const SECTIONS = ['courses-panel', 'pages-panel'];
const present = (m: Mounted, id: string) => byTestId(m, id) !== null;
const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

describe('Decks screen and the Advanced features switch', () => {
  it('hides courses, pages, sources and layout builders on a new collection; the switch shows them', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [
        { word: '사과', meaning: 'apple' },
      ]),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    await settle(() => expect(byTestId(m, `deck-row-${DECK}`)).not.toBeNull());
    for (const id of SECTIONS) expect(present(m, id)).toBe(false);
    // Nothing detected: no choice is saved, so a later advanced feature can still turn it on.
    expect(localStorage.getItem(ADVANCED_FEATURES_KEY)).toBeNull();
    // The plain Import entry stays.
    expect(present(m, 'import-export-btn')).toBe(true);

    const options = must(
      [...m.container.querySelectorAll('button')].find((b) => b.textContent === 'Options'),
      'the Options button',
    );
    await click(options);
    expect(present(m, `add-layout-form-${DECK}`)).toBe(false);

    localStorage.setItem(ADVANCED_FEATURES_KEY, '1');
    resetAdvancedFeaturesCache();
    await flush();
    for (const id of SECTIONS) expect(present(m, id)).toBe(true);
    expect(present(m, `add-layout-form-${DECK}`)).toBe(true);
    // Linked sources and folders live in Settings now.
    expect(present(m, 'sources-panel')).toBe(false);
    expect(present(m, 'deck-organization-panel')).toBe(false);
  });

  it('starts on for a collection that already uses them, and saves that, until the user turns it off', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    await settle(() => expect(present(m, 'courses-panel')).toBe(true));
    expect(present(m, 'pages-panel')).toBe(true);
    // Auto-on is saved as the choice, so deleting the last course or page keeps the panels.
    expect(localStorage.getItem(ADVANCED_FEATURES_KEY)).toBe('1');

    localStorage.setItem(ADVANCED_FEATURES_KEY, '0');
    resetAdvancedFeaturesCache();
    await flush();
    for (const id of SECTIONS) expect(present(m, id)).toBe(false);
  });

  it('stays on after the collection stops using advanced features', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const first = mounted;
    await whenLaunchCheckDone(10_000);
    await settle(() => expect(present(first, 'courses-panel')).toBe(true));
    mounted = await teardownMounted(mounted);
    resetLaunchCheck();

    // The same device, now with a collection that has no course, page or linked deck.
    resetAdvancedFeaturesCache();
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [
        { word: '사과', meaning: 'apple' },
      ]),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    await settle(() => expect(byTestId(m, `deck-row-${DECK}`)).not.toBeNull());
    for (const id of SECTIONS) expect(present(m, id)).toBe(true);
  });
});

describe('Option presets and the Advanced features switch', () => {
  it('hides "Optimize weights" on a preset row while the switch is off, and shows it when on', async () => {
    mounted = await mountWithApp(<DeckOrganizationPanel />, {
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [
        { word: '사과', meaning: 'apple' },
      ]),
    });
    const m = mounted;
    await click(byTestId(m, 'toggle-deck-organization-btn'));
    await typeInto(must(byTestId<HTMLInputElement>(m, 'new-preset-name')), 'Vocab');
    await click(byTestId(m, 'create-preset-btn'));
    await settle(() =>
      expect(m.container.querySelector('[data-testid^="preset-row-"]')).not.toBeNull(),
    );

    const optimizeButton = () =>
      [...m.container.querySelectorAll('button')].find((b) =>
        /Optimize weights|Hide optimizer/.test(b.textContent ?? ''),
      );
    expect(optimizeButton()).toBeUndefined();

    localStorage.setItem(ADVANCED_FEATURES_KEY, '1');
    resetAdvancedFeaturesCache();
    await flush();
    await click(must(optimizeButton(), 'the Optimize weights button'));
    await settle(() =>
      expect(m.container.querySelector('[data-testid="fsrs-optimizer-count"]')).not.toBeNull(),
    );

    // Off again: the button and the open optimizer panel both go.
    localStorage.setItem(ADVANCED_FEATURES_KEY, '0');
    resetAdvancedFeaturesCache();
    await flush();
    expect(optimizeButton()).toBeUndefined();
    expect(m.container.querySelector('[data-testid="fsrs-optimizer-count"]')).toBeNull();
  });
});

describe('Settings advanced switch', () => {
  it('is off for a new collection, and toggling it saves the choice on the device', async () => {
    mounted = await mountWithApp(<SettingsScreen />, {
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [
        { word: '사과', meaning: 'apple' },
      ]),
    });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'advanced-features-switch')).not.toBeNull());
    const sw = () => must(byTestId<HTMLInputElement>(m, 'advanced-features-switch'));
    expect(sw().checked).toBe(false);
    await click(sw());
    expect(sw().checked).toBe(true);
    expect(localStorage.getItem(ADVANCED_FEATURES_KEY)).toBe('1');
    await click(sw());
    expect(localStorage.getItem(ADVANCED_FEATURES_KEY)).toBe('0');
  });

  it('shows Linked sources only while the switch is on', async () => {
    mounted = await mountWithApp(<SettingsScreen />, {
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [
        { word: '사과', meaning: 'apple' },
      ]),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    await settle(() => expect(present(m, 'deck-organization-panel')).toBe(true));
    expect(present(m, 'sources-panel')).toBe(false);
    await click(must(byTestId<HTMLInputElement>(m, 'advanced-features-switch')));
    await settle(() => expect(present(m, 'sources-panel')).toBe(true));
  });

  it('is on for a collection that already uses advanced features', async () => {
    mounted = await mountWithApp(<SettingsScreen />, { initialEvents: sampleEvents() });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'advanced-features-switch')).not.toBeNull());
    expect(must(byTestId<HTMLInputElement>(m, 'advanced-features-switch')).checked).toBe(true);
  });
});

describe('Advanced features: other tabs and Reset', () => {
  const plain = () =>
    deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [{ word: '사과', meaning: 'apple' }]);
  const box = (m: Mounted) => must(byTestId<HTMLInputElement>(m, 'advanced-features-switch'));
  /** What the browser fires in this tab after another tab writes `localStorage`. */
  const fromOtherTab = async (key: string | null) => {
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', { key }));
    });
  };

  it('follows a choice another tab saved or cleared, and ignores other keys', async () => {
    mounted = await mountWithApp(<SettingsScreen />, { initialEvents: plain() });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'advanced-features-switch')).not.toBeNull());
    expect(box(m).checked).toBe(false);

    localStorage.setItem(ADVANCED_FEATURES_KEY, '1');
    await fromOtherTab('some.other.key');
    expect(box(m).checked).toBe(false);
    await fromOtherTab(ADVANCED_FEATURES_KEY);
    expect(box(m).checked).toBe(true);

    // `localStorage.clear()` in the other tab: the event has no key.
    localStorage.clear();
    await fromOtherTab(null);
    expect(box(m).checked).toBe(false);
  });

  it('"Reset Local Device Data" forgets the choice, even with an advanced collection', async () => {
    vi.stubGlobal('confirm', () => true);
    mounted = await mountWithApp(<SettingsScreen />, { initialEvents: sampleEvents() });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    await settle(() => expect(localStorage.getItem(ADVANCED_FEATURES_KEY)).toBe('1'));
    await click(byTestId(m, 'about-legal-toggle'));
    await settle(() =>
      expect(
        [...m.container.querySelectorAll('button')].find(
          (b) => b.textContent === 'Reset Local Device Data',
        ),
      ).toBeDefined(),
    );
    const reset = must(
      [...m.container.querySelectorAll('button')].find(
        (b) => b.textContent === 'Reset Local Device Data',
      ),
      'the reset button',
    );
    await click(reset);
    await settle(() => {
      expect(m.container.textContent).toContain('Local device storage cleared.');
      expect(localStorage.getItem(ADVANCED_FEATURES_KEY)).toBeNull();
      expect(box(m).checked).toBe(false);
    });
    vi.unstubAllGlobals();
  });
});
