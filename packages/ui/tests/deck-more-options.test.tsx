// @vitest-environment happy-dom
// Deck options show the everyday controls first and tuck the rest under a collapsed "More options".
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { click } from './helpers/mounted-dom.ts';

const T0 = Date.UTC(2026, 10, 1);
const DECK_ID = 'more-deck';

function oneDeck(): FlashEvent[] {
  const f = createEventFactory('other', 0, createHlcState('other', T0));
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK_ID,
        name: 'More',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
      },
      T0,
    ),
  ];
}

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

describe('Deck options "More options"', () => {
  it('keeps limits and card order outside, and retention, day start and rescheduling inside', async () => {
    mounted = await mountWithApp(createElement(LibraryScreen, { onStudyDeck: () => undefined }), {
      initialEvents: oneDeck(),
    });
    const m = mounted;
    const row = await vi.waitFor(async () => {
      await flush(1);
      return must(m.container.querySelector(`[data-testid="deck-row-${DECK_ID}"]`), 'deck row');
    });
    await click(
      must(
        [...row.querySelectorAll('button')].find((b) => b.textContent === 'Options'),
        'the Options button',
      ),
    );

    const more = must(
      row.querySelector<HTMLDetailsElement>(`[data-testid="deck-more-options-${DECK_ID}"]`),
      'the More options disclosure',
    );
    expect(more.open).toBe(false);
    expect(more.querySelector('summary')?.textContent).toBe('More options');

    const labelled = (text: string) =>
      [...row.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === text);
    for (const basic of ['New cards / day', 'Max reviews / day', 'New card order']) {
      const label = must(labelled(basic), basic);
      expect(more.contains(label)).toBe(false);
    }
    expect(more.contains(row.querySelector('input[aria-label="Target retention"]'))).toBe(true);
    expect(more.contains(row.querySelector(`[data-testid="deck-day-start-${DECK_ID}"]`))).toBe(
      true,
    );
    expect(more.contains(row.querySelector(`[data-testid="reschedule-deck-${DECK_ID}"]`))).toBe(
      true,
    );

    await click(must(more.querySelector('summary'), 'the summary'));
    expect(more.open).toBe(true);
  });
});
