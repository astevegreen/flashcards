// @vitest-environment happy-dom
// LibraryScreen cleared from REACT_COMPILER_BASELINE (#108): the deck-limit drafts and the shell's
// Import / Export request used to be copied into state by effects, and are now copied during the
// render that sees the new value. These pin what the effects did: a limit changed elsewhere refills
// only its own draft, and each new shell request opens the panel on its tab.
import type { DeckSettings } from '@flash/core';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ImportExportTab } from '../src/library/ImportExportPanel.tsx';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { flush, mountWithApp, must, typeInto, type Mounted } from './helpers/app-harness.tsx';
import { mountDeckOptionsRow, oneDeckEvents } from './helpers/deck-options.tsx';

const DECK_ID = 'limits-deck';

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

function inputLabelled(m: Mounted, label: string): HTMLInputElement {
  for (const el of m.container.querySelectorAll('label')) {
    if (el.querySelector('span')?.textContent === label) {
      return must(el.querySelector('input'), `the ${label} input`);
    }
  }
  throw new Error(`no input labelled ${label}`);
}

async function click(el: Element | null): Promise<void> {
  await act(async () => {
    must(el, 'element to click').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** Mounts LibraryScreen on the one deck and opens its Options. */
async function mountDeckOptions(): Promise<Mounted> {
  const opened = await mountDeckOptionsRow(DECK_ID, 'Limits');
  mounted = opened.mounted;
  return opened.mounted;
}

/** Another device changes the deck's settings. */
async function changeSettingsElsewhere(m: Mounted, settings: Partial<DeckSettings>): Promise<void> {
  await act(async () => {
    const f = m.app().getEventFactory();
    m.app().emitEvents([
      f.create('DeckSettingsChanged', { deck_id: DECK_ID, settings }, Date.now()),
    ]);
  });
  await flush();
}

describe('LibraryScreen deck-limit drafts follow the deck settings', () => {
  it('refills only the draft whose limit changed, and keeps the others as typed', async () => {
    const m = await mountDeckOptions();

    const deck = must(m.app().state.decks.get(DECK_ID), 'the deck');
    const newPerDay = () => inputLabelled(m, 'New cards / day');
    const maxRev = () => inputLabelled(m, 'Max reviews / day');
    expect(newPerDay().value).toBe(String(deck.settings.new_cards_per_day));

    // A half-typed review limit (empty, so nothing is committed yet).
    await typeInto(maxRev(), '');
    expect(maxRev().value).toBe('');

    // Another device changes the new-card limit: that draft follows, the typed one stays.
    const next = deck.settings.new_cards_per_day + 7;
    await changeSettingsElsewhere(m, { new_cards_per_day: next });
    expect(newPerDay().value).toBe(String(next));
    expect(maxRev().value).toBe('');
  });

  it('refills the target-retention draft when the retention changes elsewhere (#156)', async () => {
    const m = await mountDeckOptions();
    const retention = () =>
      must(
        m.container.querySelector<HTMLInputElement>('input[aria-label="Target retention"]'),
        'the retention input',
      );
    const newPerDay = () => inputLabelled(m, 'New cards / day');
    const before = must(m.app().state.decks.get(DECK_ID), 'the deck').settings.target_retention;
    expect(retention().value).toBe(String(before));
    // A half-typed new-card limit stays as typed while only the retention changes.
    await typeInto(newPerDay(), '');

    const next = before > 0.84 && before < 0.86 ? 0.8 : 0.85;
    await changeSettingsElsewhere(m, { target_retention: next });
    expect(retention().value).toBe(String(next));
    expect(newPerDay().value).toBe('');
  });
});

describe('LibraryScreen opens Import / Export for each shell request', () => {
  it('opens on the requested tab at mount and again for a new request after closing', async () => {
    const render = (request: { tab: ImportExportTab; nonce: number }) =>
      createElement(LibraryScreen, { onStudyDeck: () => undefined, initialImportExport: request });
    const first = { tab: 'import' as const, nonce: 1 };
    mounted = await mountWithApp(render(first), {
      initialEvents: oneDeckEvents(DECK_ID, 'Limits'),
    });
    const m = mounted;
    const toggle = () =>
      must(m.container.querySelector('[data-testid="import-export-btn"]'), 'the toggle');
    expect(toggle().getAttribute('aria-expanded')).toBe('true');

    await click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');

    // The same request object again (an unrelated parent render) leaves the panel closed.
    await m.rerender(render(first));
    expect(toggle().getAttribute('aria-expanded')).toBe('false');

    await m.rerender(render({ tab: 'export', nonce: 2 }));
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
  });

  it('shows the tab each request names (#156)', async () => {
    const render = (request: { tab: ImportExportTab; nonce: number }) =>
      createElement(LibraryScreen, { onStudyDeck: () => undefined, initialImportExport: request });
    const selectedTab = () =>
      must(m.container.querySelector('[role="tab"][aria-selected="true"]'), 'the selected tab')
        .textContent;
    mounted = await mountWithApp(render({ tab: 'export', nonce: 1 }), {
      initialEvents: oneDeckEvents(DECK_ID, 'Limits'),
    });
    const m = mounted;
    expect(selectedTab()).toMatch(/export/i);
    // A new request for the other tab while the panel is still open switches it.
    await m.rerender(render({ tab: 'import', nonce: 2 }));
    expect(selectedTab()).toMatch(/import/i);
    await m.rerender(render({ tab: 'export', nonce: 3 }));
    expect(selectedTab()).toMatch(/export/i);
  });
});
