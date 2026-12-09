// @vitest-environment happy-dom
// A "View words" navigation while Browse stays mounted (a new deck id, or the same deck with a new
// nonce) re-applies its deck filter during render, so the list never shows the old filter.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowseScreen } from '../src/screens/BrowseScreen.tsx';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

const T0 = Date.UTC(2026, 11, 1);

function collection(): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const events: FlashEvent[] = [];
  let at = T0;
  const next = () => {
    at += 1;
    return at;
  };
  for (const [deck, name] of [
    ['deck-one', 'First deck'],
    ['deck-two', 'Second deck'],
  ] as const) {
    events.push(
      f.create(
        'DeckCreated',
        { deck_id: deck, name, note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, language: 'ko' },
        next(),
      ),
      f.create(
        'NoteUpserted',
        {
          note_id: `note-${deck}`,
          deck_id: deck,
          source_key: deck,
          fields: { word: `word-${deck}`, meaning: `meaning-${deck}` },
        },
        next(),
      ),
    );
  }
  return events;
}

const screen = (id: string, nonce: number) => (
  <BrowseScreen initialDeckId={id} initialDeckNonce={nonce} />
);

const deckSelect = (m: Mounted): HTMLSelectElement =>
  must(
    m.container.querySelector<HTMLSelectElement>('select[aria-label="Filter by deck"]'),
    'the deck filter',
  );

const listText = (m: Mounted): string =>
  m.container.querySelector('[data-testid="browse-list"]')?.textContent ?? '';

async function pickDeck(m: Mounted, value: string): Promise<void> {
  await act(async () => {
    const select = deckSelect(m);
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    set?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('Browse deck filter set by navigation while mounted', () => {
  it('follows a new deck id and re-applies the same deck on a new nonce', async () => {
    mounted = await mountWithApp(screen('deck-one', 1), { initialEvents: collection() });
    const m = mounted;
    await vi.waitFor(
      async () => {
        await flush(1);
        expect(listText(m)).toContain('word-deck-one');
      },
      { timeout: 10_000, interval: 20 },
    );
    expect(deckSelect(m).value).toBe('deck-one');
    expect(listText(m)).not.toContain('word-deck-two');

    // Another deck's "View words" while Browse stays open.
    await m.rerender(screen('deck-two', 2));
    expect(deckSelect(m).value).toBe('deck-two');
    expect(listText(m)).toContain('word-deck-two');
    expect(listText(m)).not.toContain('word-deck-one');

    // The user widens the filter by hand; rerendering with the same props changes nothing...
    await pickDeck(m, '');
    expect(deckSelect(m).value).toBe('');
    await m.rerender(screen('deck-two', 2));
    expect(deckSelect(m).value).toBe('');

    // ...but "View words" on the same deck again (new nonce) filters to it once more.
    await m.rerender(screen('deck-two', 3));
    expect(deckSelect(m).value).toBe('deck-two');
    expect(listText(m)).not.toContain('word-deck-one');
  });
});
