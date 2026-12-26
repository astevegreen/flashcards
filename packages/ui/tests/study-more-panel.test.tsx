// @vitest-environment happy-dom
// The short panel behind "Study more": Android Back closes it, and it covers the whole deck even
// when tags are picked in Library, because it has nowhere to show them.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
} from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setBrowseFilter } from '../src/study/filterStore.ts';
import { StudyFilterPanel } from '../src/study/StudyFilterPanel.tsx';
import { flush, mountWithApp, type Mounted } from './helpers/app-harness.tsx';
import { expectBackClosesOnly } from './helpers/back-dismiss.ts';
import { byTestId, teardownMounted } from './helpers/mounted-dom.ts';

const DECK = 'deck-more-panel';

function deckEvents(): FlashEvent[] {
  const t0 = Date.now() - 60_000;
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', t0));
  const note = (key: string, tags: string[], order: number) =>
    f.create(
      'NoteUpserted',
      {
        note_id: deriveNoteId(DECK, key),
        deck_id: DECK,
        source_key: key,
        fields: { word: key, meaning: key },
        tags,
        created_order: order,
      },
      t0 + 1 + order,
    );
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'More',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: t0,
      },
      t0,
    ),
    note('사과', ['food'], 0),
    note('학교', [], 1),
  ];
}

let mounted: Mounted | undefined;
afterEach(async () => {
  setBrowseFilter({});
  mounted = await teardownMounted(mounted);
});

async function mountPanel() {
  const onClose = vi.fn<() => void>();
  mounted = await mountWithApp(
    <StudyFilterPanel deckId={DECK} onShowFilters={vi.fn()} onStart={vi.fn()} onClose={onClose} />,
    { initialEvents: deckEvents() },
  );
  await flush();
  return { m: mounted, onClose };
}

const practiceCount = (m: Mounted) =>
  Number(byTestId(m, 'custom-practice-count')?.textContent ?? Number.NaN);

describe('StudyMorePanel', () => {
  it('closes on Android Back, not on an Escape from inside', async () => {
    const { m, onClose } = await mountPanel();
    await expectBackClosesOnly(m, 'study-more-panel', onClose);
  });

  it('covers the whole deck even with a tag picked in Library', async () => {
    const all = practiceCount((await mountPanel()).m);
    expect(all).toBeGreaterThan(1);
    mounted = await teardownMounted(mounted);

    setBrowseFilter({ categories: { mode: 'any', tags: ['food'] } });
    const { m } = await mountPanel();
    expect(practiceCount(m)).toBe(all);

    // The full panel shows the tag, so there it does narrow custom study.
    await m.rerender(<StudyFilterPanel deckId={DECK} onStart={vi.fn()} onClose={vi.fn()} />);
    await flush();
    expect(practiceCount(m)).toBeLessThan(all);
  });
});
