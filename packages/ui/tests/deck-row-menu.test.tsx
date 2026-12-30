// @vitest-environment happy-dom
// A deck row shows its name, one line of counts, Study and ⋯; every other control is in the menu.
import { BUILTIN_NOTE_TYPE_IDS } from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { DECK, deckEvents } from './helpers/answer-view.tsx';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
});

async function mountRow(onViewWords?: (deckId: string) => void) {
  mounted = await mountWithApp(
    <LibraryScreen onStudyDeck={() => {}} {...(onViewWords ? { onViewWords } : {})} />,
    {
      initialEvents: deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_JA, 'ja', [
        { word: '水', meaning: 'water' },
      ]),
    },
  );
  const m = mounted;
  await whenLaunchCheckDone(10_000);
  const row = await vi.waitFor(
    async () => {
      await flush(1);
      return must(byTestId(m, `deck-row-${DECK}`), 'deck row');
    },
    { timeout: 10_000, interval: 20 },
  );
  return { m, row, menu: must(byTestId(m, `deck-menu-${DECK}`), 'deck menu') };
}

const labels = (els: Iterable<Element>) => [...els].map((b) => b.textContent);

describe('Deck row', () => {
  it('shows only Study and ⋯ outside the menu, and everything else inside it', async () => {
    const { m, row, menu } = await mountRow(() => {});
    const outside = [...row.querySelectorAll('button, select')].filter((b) => !menu.contains(b));
    expect(labels(outside)).toEqual(['Study', '⋯']);
    expect(labels(menu.querySelectorAll('button'))).toEqual([
      'Draw',
      'View cards',
      'Map',
      'Add card',
      'Options',
    ]);
    expect(menu.contains(byTestId(m, `study-direction-${DECK}`))).toBe(true);
    expect(byTestId(m, `deck-info-${DECK}`)?.querySelector('p')?.textContent).toBe(
      '1 notes · 1 new · 0 learning · 0 due',
    );
  });

  it('View cards opens that deck, and is left out where there is no Library to open', async () => {
    const onViewWords = vi.fn();
    const { m } = await mountRow(onViewWords);
    await click(byTestId(m, `view-words-${DECK}`));
    expect(onViewWords).toHaveBeenCalledWith(DECK);
    mounted = await teardownMounted(mounted);
    resetLaunchCheck();
    const without = await mountRow();
    expect(byTestId(without.m, `view-words-${DECK}`)).toBeNull();
  });

  it('Hide in the options panel closes it and gives focus back to ⋯', async () => {
    const { m, row } = await mountRow();
    const options = must(byTestId(m, `deck-options-btn-${DECK}`), 'Options');
    await click(options);
    expect(options.textContent).toBe('Hide options');
    // Without the Popover API too, choosing an item leaves focus on ⋯, not on the hidden item.
    expect(document.activeElement).toBe(byTestId(m, `deck-menu-btn-${DECK}`));
    const hide = [...row.querySelectorAll('button')].find((b) => b.textContent === 'Hide');
    await click(must(hide, 'Hide'));
    expect(options.textContent).toBe('Options');
    expect(row.querySelector('h3')).toBeNull();
    expect(document.activeElement).toBe(byTestId(m, `deck-menu-btn-${DECK}`));
  });
});
