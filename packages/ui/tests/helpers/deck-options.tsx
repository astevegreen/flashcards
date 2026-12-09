// Shared setup for tests that open one deck's Options in LibraryScreen.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { createElement } from 'react';
import { vi } from 'vitest';
import { LibraryScreen } from '../../src/screens/LibraryScreen.tsx';
import { flush, mountWithApp, must, type Mounted } from './app-harness.tsx';
import { click } from './mounted-dom.ts';

const T0 = Date.UTC(2026, 10, 1);

/** The events of one Korean deck. */
export function oneDeckEvents(deckId: string, name: string): FlashEvent[] {
  const f = createEventFactory('other', 0, createHlcState('other', T0));
  return [
    f.create(
      'DeckCreated',
      { deck_id: deckId, name, note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, language: 'ko' },
      T0,
    ),
  ];
}

/** Mounts LibraryScreen on that one deck and opens its Options; returns the mount and the row. */
export async function mountDeckOptionsRow(
  deckId: string,
  name: string,
): Promise<{ mounted: Mounted; row: Element }> {
  const mounted = await mountWithApp(
    createElement(LibraryScreen, { onStudyDeck: () => undefined }),
    { initialEvents: oneDeckEvents(deckId, name) },
  );
  const row = await vi.waitFor(async () => {
    await flush(1);
    return must(mounted.container.querySelector(`[data-testid="deck-row-${deckId}"]`), 'deck row');
  });
  const options = [...row.querySelectorAll('button')].find((b) => b.textContent === 'Options');
  await click(must(options, 'the Options button'));
  return { mounted, row };
}
