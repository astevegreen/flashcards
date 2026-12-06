// @vitest-environment happy-dom
// A starter photo, seeded the way onboarding seeds the Korean deck, shows on the study card: the
// bytes are in the media store and the revealed image field renders them.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStarterDeck, starterDeckId } from '../../core/src/starters/index.ts';
import { deriveNoteId } from '../../core/src/ids.ts';
import { startOnboardingDeck } from '../src/onboarding/starterDecks.ts';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

const KO = 'starter-ko-core';
const CAT = 'nikl:고양이:noun';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('starter image card', () => {
  it('shows the seeded photo on the 고양이 card once it is revealed', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test/cat');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const storage = createMemoryStorage();
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      platform: createTestPlatform(storage),
      initialEvents: [],
    });
    const m = mounted;
    await act(async () => startOnboardingDeck(KO, m.app()));
    await flush();

    const content = await loadStarterDeck(KO);
    const image = content.notes.find((n) => n.key === CAT)?.fields['image'] ?? '';
    const hash = image.slice('media:'.length);
    expect(storage.media.get(hash)?.mime).toBe('image/jpeg');
    expect(m.app().state.media.has(hash)).toBe(true);

    // Leave only the cat's cards to study.
    const catId = deriveNoteId(starterDeckId(KO), CAT);
    const factory = m.app().getEventFactory();
    const others = [...m.app().state.cards.values()].filter((c) => c.note_id !== catId);
    await act(async () =>
      m
        .app()
        .emitEvents(
          others.map((c) => factory.create('CardSuspended', { card_id: c.id }, Date.now())),
        ),
    );
    await flush();
    expect(byTestId(m, 'study-card-body')).not.toBeNull();

    let shown: Element | null = null;
    for (let i = 0; i < 6 && !shown; i += 1) {
      await pressKey(' ');
      await flush();
      shown = m.container.querySelector('[data-testid="back-field-image"] img');
    }
    expect(shown?.getAttribute('src')).toBe('blob:test/cat');
  }, 30_000);
});
