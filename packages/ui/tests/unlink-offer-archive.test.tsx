// @vitest-environment happy-dom
// Unlink asks whether the decks a linked source made go too (Keep / Unlink and archive / Cancel),
// and a deck kept after its source was unlinked carries a yellow "archived" flag on the Decks
// screen that offers to archive it later.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import type { SourcesRegistry } from '@flash/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SourcesPanel } from '../src/components/SourcesPanel.tsx';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
  localStorage.clear();
});

const URL = 'https://example.com/words.flashpkg';
const DECK_ID = 'deck-words';
const PLAIN_ID = 'deck-plain';

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

function factory() {
  return createEventFactory('dev-u', 0, createHlcState('dev-u', Date.UTC(2026, 11, 1)));
}

/** A deck made by a `.flashpkg` URL subscription, and a deck that was never linked. */
function linkedCollection(f = factory()): FlashEvent[] {
  return [
    f.create('DeckCreated', {
      deck_id: DECK_ID,
      name: 'Words from a package',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      source: { kind: 'package_url', uri: URL },
    }),
    f.create('DeckCreated', {
      deck_id: PLAIN_ID,
      name: 'Typed words',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
    }),
  ];
}

function buttonByText(root: ParentNode, text: string): HTMLButtonElement {
  return must(
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text),
    `button "${text}"`,
  );
}

const dialog = () =>
  document.querySelector<HTMLDialogElement>('[data-testid="unlink-decks-dialog"]');

const SECOND_ID = 'deck-words-2';

/** A second deck from the same subscription, and an archived third one Unlink leaves alone. */
function moreDecks(f = factory()): FlashEvent[] {
  return [
    f.create('DeckCreated', {
      deck_id: SECOND_ID,
      name: 'More words',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      source: { kind: 'package_url', uri: URL },
    }),
    f.create('DeckCreated', {
      deck_id: 'deck-words-old',
      name: 'Old words',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      source: { kind: 'package_url', uri: URL },
    }),
    f.create('DeckSettingsChanged', { deck_id: 'deck-words-old', archived: true }),
  ];
}

/** The Sources panel with one URL subscription; clicks its Unlink. */
async function clickUnlink(initialEvents: FlashEvent[]) {
  const storage = createMemoryStorage();
  const registry: SourcesRegistry = {
    googleSources: [],
    localFolders: [],
    packageSubscriptions: [
      { id: 'sub-1', url: URL, title: 'Words', packageId: 'pkg:words', version: '1.0.0' },
    ],
    catalogs: [],
  };
  storage.kv.set('linked_sources_v1', registry);
  const onStatus = vi.fn();
  mounted = await mountWithApp(
    <SourcesPanel onStatusMessage={onStatus} onErrorMessage={() => {}} />,
    { platform: createTestPlatform(storage), initialEvents },
  );
  const m = mounted;
  await whenLaunchCheckDone(10_000);
  const row = await settle(() =>
    must(m.container.querySelector('[data-testid="pkg-sub-row-pkg:words"]'), 'package row'),
  );
  await click(buttonByText(row, 'Unlink'));
  return { m, onStatus, storage };
}

async function mountSources() {
  const { m, onStatus } = await clickUnlink(linkedCollection());
  const asked = await settle(() => must(dialog(), 'the unlink question'));
  expect(asked.textContent).toContain('Unlink “Words”?');
  expect(asked.querySelector('[data-testid="unlink-decks-list"]')?.textContent).toContain(
    'Words from a package',
  );
  return { m, asked, onStatus };
}

const deck = (m: Mounted, id: string) => must(m.app().state.decks.get(id), id);

describe('Unlink offers to archive the decks a source made', () => {
  it('Keep deck unlinks and leaves the deck in study', async () => {
    const { m, asked, onStatus } = await mountSources();
    await click(buttonByText(asked, 'Keep deck'));
    await settle(() => expect(deck(m, DECK_ID).source).toBeUndefined());
    expect(deck(m, DECK_ID).archived).toBeFalsy();
    expect(onStatus).toHaveBeenLastCalledWith(expect.stringMatching(/remain intact/));
  }, 30_000);

  it('Unlink and archive deck unlinks and archives it', async () => {
    const { m, asked, onStatus } = await mountSources();
    await click(buttonByText(asked, 'Unlink and archive deck'));
    await settle(() => expect(deck(m, DECK_ID).archived).toBe(true));
    expect(deck(m, DECK_ID).source).toBeUndefined();
    expect(deck(m, PLAIN_ID).archived).toBeFalsy();
    expect(onStatus).toHaveBeenLastCalledWith('Source unlinked and 1 deck archived.');
  }, 30_000);

  it('Cancel writes nothing', async () => {
    const { m, asked } = await mountSources();
    await click(buttonByText(asked, 'Cancel'));
    await settle(() => expect(dialog()).toBeNull());
    expect(deck(m, DECK_ID).source).toEqual({ kind: 'package_url', uri: URL });
    expect(deck(m, DECK_ID).archived).toBeFalsy();
  }, 30_000);
});

describe('Unlink with several decks, or none', () => {
  it('lists only the decks still in study, and archives them all', async () => {
    const f = factory();
    const { m, onStatus } = await clickUnlink([...linkedCollection(f), ...moreDecks(f)]);
    const asked = await settle(() => must(dialog(), 'the unlink question'));
    const listed = asked.querySelector('[data-testid="unlink-decks-list"]')?.textContent ?? '';
    expect(listed).toContain('Words from a package');
    expect(listed).toContain('More words');
    expect(listed).not.toContain('Old words');
    expect(buttonByText(asked, 'Keep decks')).toBeTruthy();
    await click(buttonByText(asked, 'Unlink and archive decks'));
    await settle(() => expect(deck(m, SECOND_ID).archived).toBe(true));
    expect(deck(m, DECK_ID).archived).toBe(true);
    expect(deck(m, PLAIN_ID).archived).toBeFalsy();
    expect(onStatus).toHaveBeenLastCalledWith('Source unlinked and 2 decks archived.');
  }, 30_000);

  it('a source with no deck in study unlinks at once, without asking', async () => {
    const f = factory();
    const events = [
      ...linkedCollection(f),
      f.create('DeckSettingsChanged', { deck_id: DECK_ID, archived: true }),
    ];
    const { m, onStatus } = await clickUnlink(events);
    await settle(() =>
      expect(onStatus).toHaveBeenLastCalledWith(expect.stringMatching(/remain intact/)),
    );
    expect(dialog()).toBeNull();
    expect(deck(m, DECK_ID).source).toBeUndefined();
  }, 30_000);
});

describe('the yellow "archived" flag on an unlinked deck', () => {
  it('shows only on a kept unlinked deck, and archives it when confirmed', async () => {
    const f = factory();
    const events = [
      ...linkedCollection(f),
      f.create('SourceUnlinked', { target_kind: 'deck', target_id: DECK_ID }),
    ];
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: events,
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);

    const flag = await settle(() =>
      must(
        m.container.querySelector<HTMLButtonElement>(
          `[data-testid="unlinked-deck-flag-${DECK_ID}"]`,
        ),
        'the flag',
      ),
    );
    expect(flag.textContent).toContain('archived');
    expect(flag.textContent).toContain('linked file was unlinked');
    expect(flag.className).toContain('text-[var(--fg)]');
    expect(m.container.querySelector(`[data-testid="unlinked-deck-flag-${PLAIN_ID}"]`)).toBeNull();

    await click(flag);
    const asked = await settle(() => must(dialog(), 'the archive question'));
    expect(asked.textContent).toContain('Archive “Words from a package”?');
    await click(buttonByText(asked, 'Archive deck'));
    await settle(() => expect(deck(m, DECK_ID).archived).toBe(true));
    expect(m.container.querySelector(`[data-testid="unlinked-deck-flag-${DECK_ID}"]`)).toBeNull();
  }, 30_000);

  it('a linked deck shows no flag', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: linkedCollection(),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    await settle(() =>
      must(m.container.querySelector(`[data-testid="deck-row-${DECK_ID}"]`), 'deck row'),
    );
    expect(m.container.querySelector('[data-testid^="unlinked-deck-flag-"]')).toBeNull();
  }, 30_000);
});
