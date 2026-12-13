// @vitest-environment happy-dom
// A one-deck export is not a backup (it must not set lastBackupAt), its file name keeps the deck's
// own script, the "archived" flag is readable in text, and the Delete button names its deck.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import type { DeviceMeta } from '@flash/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeFileStem } from '../src/export/safeFileStem.ts';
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

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

function deckEvents(): FlashEvent[] {
  const f = createEventFactory('dev-n', 0, createHlcState('dev-n', Date.UTC(2026, 11, 1)));
  const deck = (deck_id: string, name: string) =>
    f.create('DeckCreated', {
      deck_id,
      name,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
    });
  return [
    deck('deck-ja', '日本語'),
    deck('deck-old', 'Old words'),
    f.create('DeckSettingsChanged', { deck_id: 'deck-old', archived: true }),
  ];
}

describe('safeFileStem', () => {
  it('keeps letters and digits of any script', () => {
    expect(safeFileStem('日本語')).toBe('日本語');
    expect(safeFileStem('한국어')).toBe('한국어');
    expect(safeFileStem('Korean Core 2')).toBe('korean-core-2');
  });

  it('turns forbidden characters into one dash and trims', () => {
    expect(safeFileStem('Deck: 1/2?')).toBe('deck-1-2');
    expect(safeFileStem('  ..a<b>|c*"d\\e..  ')).toBe('a-b-c-d-e');
  });

  it('falls back, avoids reserved names and caps the length', () => {
    expect(safeFileStem('???')).toBe('deck');
    expect(safeFileStem('', 'page')).toBe('page');
    expect(safeFileStem('CON')).toBe('con-file');
    expect(safeFileStem('nul')).not.toBe('nul');
    expect(Array.from(safeFileStem('가'.repeat(200)))).toHaveLength(80);
  });

  it('keeps combining marks, in NFC and NFD input', () => {
    const names = ['हिन्दी', 'ภาษาไทย', 'が', 'Tiếng Việt', '한국어'];
    for (const name of names) {
      const expected = name.toLowerCase().replaceAll(' ', '-').normalize('NFC');
      expect(safeFileStem(name)).toBe(expected);
      expect(safeFileStem(name.normalize('NFD'))).toBe(expected);
    }
    expect(safeFileStem('हिन्दी')).toBe('हिन्दी');
    expect(safeFileStem('ภาษาไทย')).toBe('ภาษาไทย');
    expect(safeFileStem('が')).toBe('が');
    expect(safeFileStem('Tiếng Việt')).toBe('tiếng-việt');
    expect(safeFileStem('각')).toBe('각');
  });

  it('never cuts a letter from its marks or splits a surrogate pair when capping', () => {
    const marked = `${'a'.repeat(79)}q\u0301\u0302\u0303b`;
    const cut = safeFileStem(marked);
    expect(cut).toBe('a'.repeat(79));
    expect(safeFileStem(`${'a'.repeat(78)}é`)).toBe(`${'a'.repeat(78)}é`);
    const hindi = safeFileStem('हिन्दी'.repeat(40));
    expect(Array.from(hindi).length).toBeLessThanOrEqual(80);
    const astral = safeFileStem('𠀀'.repeat(100));
    expect(Array.from(astral)).toHaveLength(80);
    expect(encodeURIComponent(astral)).not.toBe('');
  });

  it('still drops reserved characters, control characters and trailing dots', () => {
    expect(safeFileStem('a\u0000b\u001Fc\u007Fd')).toBe('a-b-c-d');
    expect(safeFileStem('हिन्दी: 1/2.')).toBe('हिन्दी-1-2');
    expect(safeFileStem('NUL.')).toBe('nul-file');
  });
});

describe('Library screen', () => {
  it('exports one deck under its own name and does not count it as a backup', async () => {
    const downloadFile = vi.fn(async () => {});
    const storage = createMemoryStorage();
    const setDeviceMeta = vi.spyOn(storage, 'setDeviceMeta');
    const platform = createTestPlatform(storage, { files: { downloadFile } as never });
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      platform,
      initialEvents: deckEvents(),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    const q = (id: string) => m.container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

    await click(await settle(() => must(q('import-export-btn'), 'Import / export')));
    await click(await settle(() => must(q('import-export-tab-export'), 'Export tab')));
    await click(await settle(() => must(q('export-deck-btn'), 'Export Deck')));

    await settle(() => expect(downloadFile).toHaveBeenCalled());
    const calls = downloadFile.mock.calls as unknown as string[][];
    expect(calls[0]?.[0]).toBe('日本語.flashpkg');
    const metas = setDeviceMeta.mock.calls.map((c) => (c as unknown as [DeviceMeta])[0]);
    expect(metas.some((meta) => meta.lastBackupAt !== undefined)).toBe(false);
  }, 30_000);

  it('names the archived deck on its Delete button', async () => {
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: deckEvents(),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);
    await click(
      await settle(() =>
        must(
          m.container.querySelector<HTMLElement>('[data-testid="toggle-archived-decks-btn"]'),
          'archived toggle',
        ),
      ),
    );
    const del = await settle(() =>
      must(
        m.container.querySelector<HTMLElement>('[data-testid="delete-deck-btn-deck-old"]'),
        'Delete',
      ),
    );
    expect(del.getAttribute('aria-label')).toBe('Delete Old words');
  }, 30_000);
});
