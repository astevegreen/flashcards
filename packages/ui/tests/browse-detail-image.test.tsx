// @vitest-environment happy-dom
// The Library detail pane shows an image field as a thumbnail (the stored file), not the word "Image".
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deriveNoteId } from '../../core/src/ids.ts';
import { starterDeckId } from '../../core/src/starters/index.ts';
import { NoteDetailPane } from '../src/browse/NoteDetailPane.tsx';
import { startOnboardingDeck } from '../src/onboarding/starterDecks.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';
import { teardownMounted } from './helpers/mounted-dom.ts';

const KO = 'starter-ko-core';
const CAT = 'nikl:고양이:noun';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('Library detail pane image field', () => {
  it('renders the photo as an image, never the word "Image"', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test/cat');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    mounted = await mountWithApp(<div />, {
      platform: createTestPlatform(createMemoryStorage()),
      initialEvents: [],
    });
    const m = mounted;
    await act(async () => startOnboardingDeck(KO, m.app()));
    await flush();
    const note = must(m.app().state.notes.get(deriveNoteId(starterDeckId(KO), CAT)));
    await m.rerender(<NoteDetailPane note={note} onEdit={() => {}} />);
    await vi.waitFor(
      async () => {
        await flush(1);
        expect(
          m.container.querySelector('[data-testid="browse-detail"] img')?.getAttribute('src'),
        ).toBe('blob:test/cat');
      },
      { timeout: 10_000, interval: 20 },
    );
    expect(m.container.textContent).not.toMatch(/\bImage\b/);
  }, 30_000);
});
