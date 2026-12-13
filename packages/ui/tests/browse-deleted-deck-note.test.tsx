// @vitest-environment happy-dom
// A note another device wrote into a deck after this one deleted it (before the delete reached it)
// is newer than the tombstone, so replay keeps it, but its deck stays hidden: Browse leaves it out
// of the list, the category list and the counts.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { createElement } from 'react';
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
  const a = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const b = createEventFactory('dev-b', 0, createHlcState('dev-b', T0 + 60_000));
  const deck = (deck_id: string, name: string, at: number) =>
    a.create(
      'DeckCreated',
      { deck_id, name, note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, language: 'ko' },
      at,
    );
  const note = (
    f: typeof a,
    deck_id: string,
    key: string,
    at: number,
    tags: string[] = [],
    ai = false,
  ) =>
    f.create(
      'NoteUpserted',
      {
        note_id: `note-${key}`,
        deck_id,
        source_key: key,
        fields: { word: `word-${key}`, meaning: `meaning-${key}` },
        ...(tags.length > 0 ? { tags } : {}),
        ...(ai ? { provenance: { source: 'ai' as const, reviewed: false } } : {}),
      },
      at,
    );
  return [
    deck('deck-live', 'Live words', T0),
    note(a, 'deck-live', 'live', T0 + 1, ['kept']),
    deck('deck-gone', 'Old words', T0 + 2),
    note(a, 'deck-gone', 'old', T0 + 3),
    a.create('DeckSettingsChanged', { deck_id: 'deck-gone', archived: true }, T0 + 4),
    a.create('DeckDeleted', { deck_id: 'deck-gone' }, T0 + 5),
    // Device b had not seen the delete: an AI note, and one it archived.
    note(b, 'deck-gone', 'late', T0 + 60_001, ['orphan'], true),
    note(b, 'deck-gone', 'shelved', T0 + 60_002),
    b.create('NoteArchived', { note_id: 'note-shelved' }, T0 + 60_003),
  ];
}

describe('Browse after a deck delete', () => {
  it('leaves out a note written into the deleted deck by a device that missed the delete', async () => {
    mounted = await mountWithApp(createElement(BrowseScreen), { initialEvents: collection() });
    const m = mounted;
    await vi.waitFor(
      async () => {
        await flush(1);
        const list = must(m.container.querySelector('[data-testid="browse-list"]'), 'the list');
        expect(list.textContent).toContain('word-live');
      },
      { timeout: 10_000, interval: 20 },
    );
    const state = m.app().getState();
    expect(state.notes.get('note-late')?.deck_id).toBe('deck-gone');
    const list = must(m.container.querySelector('[data-testid="browse-list"]'));
    expect(list.textContent).not.toContain('word-late');
    expect(list.textContent).not.toContain('word-old');
    expect(m.container.textContent).not.toContain('orphan');
    // Neither counter counts them: no AI card to check, and no Archived option at all.
    const filter = must(
      m.container.querySelector<HTMLSelectElement>('[data-testid="browse-state-filter"]'),
    );
    expect(filter.textContent).toContain('AI cards to check (0)');
    expect(filter.querySelector('option[value="archived"]')).toBeNull();
  });
});
