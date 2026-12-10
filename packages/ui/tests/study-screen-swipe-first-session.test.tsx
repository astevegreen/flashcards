// @vitest-environment happy-dom
// Pins `firstSession || !syncAskPending` in StudyScreen (#277): on a phone's first study session
// a sync prompt module that is still loading must not hold the swipe guide back. This file runs
// alone so the screen's module-level "prompt loaded" cache starts empty, and the mocked preload
// never settles, which keeps the sync ask pending for the whole test.
import { BUILTIN_NOTE_TYPE_IDS, createEventFactory, createHlcState } from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as SyncSlot from '../src/onboarding/DeferredSyncPromptSlot.tsx';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { mayShowAsk } from '../src/state/sessionAsks.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/onboarding/DeferredSyncPromptSlot.tsx', async (importActual) => ({
  ...(await importActual<typeof SyncSlot>()),
  preloadDeferredSyncPrompt: () => new Promise<void>(() => {}),
}));

const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
const DECK = 'deck-first';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
});

describe('swipe guide on the first session', () => {
  it('shows while the sync prompt module is still loading', async () => {
    // A phone: the primary pointer is coarse.
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query.includes('coarse'),
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
    const storage = createMemoryStorage();
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      platform: createTestPlatform(storage),
      initialEvents: [
        f.create(
          'DeckCreated',
          {
            deck_id: DECK,
            name: 'First',
            note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
            language: 'ko',
            created_at: T0,
          },
          T0,
        ),
        f.create(
          'NoteUpserted',
          {
            note_id: 'first-n0',
            deck_id: DECK,
            source_key: 'n0',
            fields: { word: '사과', meaning: 'apple' },
            tags: [],
            created_order: 0,
          },
          T0 + 1,
        ),
      ],
    });
    const m = mounted;
    await act(async () => m.app().setActiveDeckId(DECK));
    await flush(5);

    expect(byTestId(m, 'onboarding-sync-prompt')).toBeNull();
    expect(byTestId(m, 'swipe-guide')).not.toBeNull();
    expect(mayShowAsk(storage, 'swipe')).toBe(true);
  }, 30_000);
});
