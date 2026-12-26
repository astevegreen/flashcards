// @vitest-environment happy-dom
// "All caught up for today!" offers Study more, which opens custom study (extra new cards today,
// review ahead, practice) on its own, not at the bottom of the full Filter panel.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
} from '@flash/core';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { advance, flush, mountWithApp, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
const DECK = 'deck-study-more';

function deckEvents(): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'More',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0,
    ),
    f.create(
      'NoteUpserted',
      {
        note_id: deriveNoteId(DECK, 'n0'),
        deck_id: DECK,
        source_key: 'n0',
        fields: { word: '사과', meaning: 'apple' },
        tags: [],
        created_order: 0,
      },
      T0 + 1,
    ),
  ];
}

let mounted: Mounted | undefined;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(T0 + 60 * 60 * 1000);
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  vi.useRealTimers();
});

async function pressId(m: Mounted, id: string): Promise<void> {
  const el = byTestId(m, id);
  if (!el) throw new Error(`no ${id}`);
  await click(el);
  await flush();
}

describe('caught-up Study more', () => {
  it('opens custom study with extra new cards today', async () => {
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      initialEvents: deckEvents(),
    });
    const m = mounted;
    await act(async () => m.app().setActiveDeckId(DECK));
    await flush();
    // Graduate the only card so the screen is caught up.
    for (let i = 0; i < 10 && byTestId(m, 'reveal-button'); i += 1) {
      await pressId(m, 'reveal-button');
      await pressId(m, 'rate-good');
      for (let s = 0; s < 15; s += 1) await advance(60_000);
      await flush();
    }
    // The session's one ask (the sync prompt) comes first; "All caught up" follows its answer.
    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'onboarding-sync-prompt')).not.toBeNull();
    });
    await pressId(m, 'onboarding-sync-dismiss');
    // The caught-up panel is lazily loaded.
    await vi.waitFor(async () => {
      await flush(1);
      expect(m.container.textContent).toContain('All caught up for today!');
    });

    await pressId(m, 'study-more-btn');
    await vi.waitFor(async () => {
      await flush(1);
      expect(m.container.querySelector('[aria-label="Extra new cards today"]')).not.toBeNull();
    });
    expect(byTestId(m, 'study-more-scope')?.textContent).toBe('More');
    expect(byTestId(m, 'study-filter-panel')).toBeNull();

    // Closing goes back to the caught-up panel.
    await pressId(m, 'study-more-close');
    expect(byTestId(m, 'study-more-panel')).toBeNull();
    await pressId(m, 'study-more-btn');

    // The full filter is one tap away, and replaces the short panel.
    await pressId(m, 'study-more-filters');
    expect(byTestId(m, 'study-filter-panel')).not.toBeNull();
    expect(byTestId(m, 'study-more-panel')).toBeNull();
    await pressId(m, 'study-filter-close');

    // The header's Filter button opens the full panel, also from the short one.
    await pressId(m, 'study-more-btn');
    await pressId(m, 'study-filter-btn');
    expect(byTestId(m, 'study-filter-panel')).not.toBeNull();
    expect(byTestId(m, 'study-more-panel')).toBeNull();
    await pressId(m, 'study-filter-btn');
    expect(byTestId(m, 'study-filter-panel')).toBeNull();

    // Adding extra new cards closes the panel.
    await pressId(m, 'study-more-btn');
    await pressId(m, 'custom-extra-new-apply');
    expect(byTestId(m, 'study-more-panel')).toBeNull();
    expect(byTestId(m, 'study-more-btn')).not.toBeNull();
  }, 30_000);
});
