// @vitest-environment happy-dom
// The Decks screen's Study direction choice: each option writes the deck's enabled layouts, and a
// deck whose layouts match no option shows no choice until the user picks one.
import { BUILTIN_NOTE_TYPE_IDS, getEnabledLayoutsForDeck } from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { DECK, DRAW_LAYOUT, deckEvents } from './helpers/answer-view.tsx';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

const REC = 'layout:vocab-ko:recognition';
const PROD = 'layout:vocab-ko:production';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
});

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

async function mountDeck(noteTypeId: string, language: string): Promise<Mounted> {
  mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
    initialEvents: deckEvents(noteTypeId, language, [{ word: '사과', meaning: 'apple' }]),
  });
  const m = mounted;
  await whenLaunchCheckDone(10_000);
  await settle(() => expect(byTestId(m, `deck-row-${DECK}`)).not.toBeNull());
  return m;
}

const select = (m: Mounted) => must(byTestId<HTMLSelectElement>(m, `study-direction-${DECK}`));
const enabled = (m: Mounted) =>
  getEnabledLayoutsForDeck(m.app().state, must(m.app().state.decks.get(DECK))).map((l) => l.id);
const optionLabels = (m: Mounted) => [...select(m).options].map((o) => o.textContent);

async function pick(m: Mounted, value: string): Promise<void> {
  await act(async () => {
    const el = select(m);
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}

describe('Decks screen: Study direction', () => {
  it('replaces the Recognition / Production toggles and writes each option', async () => {
    const m = await mountDeck(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko');
    expect(byTestId(m, `layout-toggle-${DECK}-recognition`)).toBeNull();
    expect(byTestId(m, `layout-toggle-${DECK}-production`)).toBeNull();
    expect(select(m).getAttribute('aria-label')).toBe('Study direction');
    expect(optionLabels(m)).toEqual(['Korean → English', 'English → Korean', 'Both ways']);
    expect(select(m).value).toBe('recognition');

    await pick(m, 'production');
    expect(enabled(m)).toEqual([PROD]);
    expect(select(m).value).toBe('production');

    await pick(m, 'both');
    expect(enabled(m)).toEqual([PROD, REC]);
    expect(select(m).value).toBe('both');

    await pick(m, 'recognition');
    expect(enabled(m)).toEqual([REC]);
    expect(select(m).value).toBe('recognition');
  });

  it('keeps other layout toggles, and offers "other card types only" once one is on', async () => {
    const m = await mountDeck(BUILTIN_NOTE_TYPE_IDS.VOCAB_JA, 'ja');
    expect(optionLabels(m)).toEqual(['Japanese → English', 'English → Japanese', 'Both ways']);
    await click(byTestId(m, `layout-toggle-${DECK}-draw`));
    expect(enabled(m)).toContain(DRAW_LAYOUT);
    expect(optionLabels(m)).toContain('Other card types only');

    await pick(m, 'other');
    expect(enabled(m)).toEqual([DRAW_LAYOUT]);
    expect(select(m).value).toBe('other');
  });

  it('a deck with no layout enabled shows no choice and writes nothing until a pick', async () => {
    const m = await mountDeck(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko');
    await act(async () =>
      m.app().updateDeckSettings(DECK, { settings: { enabled_layout_ids: [] } }),
    );
    await flush();
    const version = m.app().stateVersion;
    expect(select(m).value).toBe('');
    expect(optionLabels(m)[0]).toBe('Choose a direction');
    expect(m.app().state.decks.get(DECK)?.settings.enabled_layout_ids).toEqual([]);
    expect(m.app().stateVersion).toBe(version);

    await pick(m, 'production');
    expect(enabled(m)).toEqual([PROD]);
  });

  it('a note type without a Production layout keeps its plain toggles', async () => {
    const m = await mountDeck(BUILTIN_NOTE_TYPE_IDS.CLOZE, 'ja');
    expect(byTestId(m, `study-direction-${DECK}`)).toBeNull();
    expect(byTestId(m, `layout-toggle-${DECK}-recognition`)).not.toBeNull();
  });
});
