// @vitest-environment happy-dom
// Duplicate finder bulk actions: per-note checkboxes, "Select extra copies" (keeps the oldest note
// of each group), Select none, "Archive selected (n)" behind a confirm, and "Tag selected".
// Archive is the only removal: archived notes stay in the collection, restorable.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DuplicateFinderPanel } from '../src/browse/DuplicateFinderPanel.tsx';
import { flush, mountWithApp, typeInto, type Mounted } from './helpers/app-harness.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = Date.UTC(2026, 10, 2);

/** "Mine" (older) and "List" (newer) share 학교 and 사과; 바다 is only in List. */
function collection(): FlashEvent[] {
  return twoDecks([
    ['m1', 'mine', '학교'],
    ['m2', 'mine', '사과'],
    ['l1', 'list', '학교'],
    ['l2', 'list', '사과'],
    ['l3', 'list', '바다'],
  ]);
}

/** `count` words, each in both decks: `count` duplicate groups (`m<i>` kept, `l<i>` extra). */
function manyGroups(count: number): FlashEvent[] {
  const notes: [string, string, string][] = [];
  for (let i = 0; i < count; i += 1) {
    const word = `단어${String(i).padStart(3, '0')}`;
    notes.push([`m${i}`, 'mine', word], [`l${i}`, 'list', word]);
  }
  return twoDecks(notes);
}

function twoDecks(
  notes: readonly (readonly [id: string, deckId: string, word: string])[],
): FlashEvent[] {
  const f = createEventFactory('dev-d', 0, createHlcState('dev-d', T0));
  const deck = (id: string, name: string, createdAt: number) =>
    f.create('DeckCreated', {
      deck_id: id,
      name,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      created_at: createdAt,
    });
  const note = (id: string, deckId: string, word: string) =>
    f.create('NoteUpserted', {
      note_id: id,
      deck_id: deckId,
      source_key: id,
      fields: { word, meaning: '' },
    });
  return [
    // Created out of name order, so the oldest deck is not simply the first listed.
    deck('list', 'A list', T0),
    deck('mine', 'My deck', T0 - 86_400_000),
    ...notes.map(([id, deckId, word]) => note(id, deckId, word)),
  ];
}

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mountPanel(events: FlashEvent[] = collection()): Promise<Mounted> {
  mounted = await mountWithApp(null, { initialEvents: events });
  await mounted.rerender(
    createElement(DuplicateFinderPanel, { onOpen: () => undefined, onClose: () => undefined }),
  );
  await flush();
  return mounted;
}

const q = <T extends Element = HTMLElement>(m: Mounted, testId: string) => {
  const el = m.container.querySelector<T & Element>(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`missing ${testId}`);
  return el;
};
const checkbox = (m: Mounted, noteId: string): HTMLInputElement => {
  const box = q(m, `duplicate-note-${noteId}`).querySelector<HTMLInputElement>(
    '[data-testid="duplicate-select"]',
  );
  if (!box) throw new Error(`no checkbox for ${noteId}`);
  return box;
};
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
  await flush(1);
};
const archived = (m: Mounted) =>
  [...m.app().state.notes.values()].filter((n) => n.archived).map((n) => n.id);

describe('duplicate finder bulk actions', () => {
  it('selects the extra copies, keeping the note of the oldest deck', async () => {
    const m = await mountPanel();
    expect(q(m, 'duplicate-group-count').textContent).toBe('(2)');
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (0)');
    expect(q<HTMLButtonElement>(m, 'duplicate-archive-selected').disabled).toBe(true);

    await click(q(m, 'duplicate-select-extras'));
    expect(checkbox(m, 'l1').checked).toBe(true);
    expect(checkbox(m, 'l2').checked).toBe(true);
    expect(checkbox(m, 'm1').checked).toBe(false);
    expect(checkbox(m, 'm2').checked).toBe(false);
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (2)');

    await click(q(m, 'duplicate-select-none'));
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (0)');

    // A checkbox toggles one note.
    await click(checkbox(m, 'm1'));
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (1)');
  });

  it('archives one selected note without a confirm', async () => {
    const m = await mountPanel();
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    await click(checkbox(m, 'l1'));
    await click(q(m, 'duplicate-archive-selected'));
    expect(confirm).not.toHaveBeenCalled();
    expect(archived(m)).toEqual(['l1']);
    expect(q(m, 'duplicate-group-count').textContent).toBe('(1)');
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (0)');
  });

  it('asks before archiving several notes, and archives nothing when cancelled', async () => {
    const m = await mountPanel();
    const confirm = vi.fn((_message?: string) => false);
    vi.stubGlobal('confirm', confirm);
    await click(q(m, 'duplicate-select-extras'));
    await click(q(m, 'duplicate-archive-selected'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]?.[0]).toMatch(/^Archive 2 notes\?.*restore them/);
    expect(archived(m)).toEqual([]);

    confirm.mockReturnValue(true);
    await click(q(m, 'duplicate-archive-selected'));
    expect(new Set(archived(m))).toEqual(new Set(['l1', 'l2']));
    // Archived, not deleted: the notes are still in the collection.
    expect(m.app().state.notes.has('l1')).toBe(true);
    expect(q(m, 'duplicate-group-count').textContent).toBe('(0)');
    expect(q(m, 'duplicate-message').textContent).toBe(
      'Archived 2 notes. Restore them from Archived in Library.',
    );
  });

  it('tags the selected notes with the typed tag', async () => {
    const m = await mountPanel();
    await click(q(m, 'duplicate-select-extras'));
    await typeInto(q<HTMLInputElement>(m, 'duplicate-tag-input'), 'topik, copy');
    await click(q(m, 'duplicate-tag-selected'));
    const tags = (id: string) => m.app().state.notes.get(id)?.tags ?? [];
    expect(tags('l1')).toEqual(expect.arrayContaining(['topik', 'copy']));
    expect(tags('l2')).toEqual(expect.arrayContaining(['topik', 'copy']));
    expect(tags('m1')).toEqual([]);
    expect(q(m, 'duplicate-message').textContent).toBe('Added "topik", "copy" to 2 notes.');
  });

  it('reports an invalid tag and changes nothing', async () => {
    const m = await mountPanel();
    await click(checkbox(m, 'l1'));
    await typeInto(q<HTMLInputElement>(m, 'duplicate-tag-input'), 'Grammar::::Particles');
    await click(q(m, 'duplicate-tag-selected'));
    expect(q(m, 'duplicate-message').textContent).toContain('is not a valid tag name');
    expect(m.app().state.notes.get('l1')?.tags).toEqual([]);
  });

  it('selects extra copies only in the groups on screen, past the first page too once shown', async () => {
    const m = await mountPanel(manyGroups(55));
    expect(q(m, 'duplicate-group-count').textContent).toBe('(55)');
    expect(m.container.querySelectorAll('[data-testid="duplicate-group"]')).toHaveLength(50);

    await click(q(m, 'duplicate-select-extras'));
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (50)');

    // The hidden page stays unselected when it opens, so an archive never reaches unseen notes.
    await click(q(m, 'duplicate-show-more'));
    expect(m.container.querySelectorAll('[data-testid="duplicate-group"]')).toHaveLength(55);
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (50)');
    expect(checkbox(m, 'l54').checked).toBe(false);

    // With every group shown, it selects one extra copy per group.
    await click(q(m, 'duplicate-select-extras'));
    expect(q(m, 'duplicate-archive-selected').textContent).toBe('Archive selected (55)');
    expect(checkbox(m, 'l54').checked).toBe(true);
    expect(checkbox(m, 'm54').checked).toBe(false);
  });

  it('hides Korean homonyms with distinct Hanja by default and lets the user toggle them on', async () => {
    const f = createEventFactory('dev-h', 0, createHlcState('dev-h', T0));
    const events: FlashEvent[] = [
      f.create('DeckCreated', {
        deck_id: 'vocab',
        name: 'Korean Vocabulary',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0 - 86_400_000,
      }),
      f.create('DeckCreated', {
        deck_id: 'idiom',
        name: '한자성어',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      }),
      f.create('NoteUpserted', {
        note_id: 'v-soc',
        deck_id: 'vocab',
        source_key: 'v-soc',
        fields: { word: '사회', hanja: '社會', meaning: 'society' },
      }),
      f.create('NoteUpserted', {
        note_id: 'i-soc',
        deck_id: 'idiom',
        source_key: 'i-soc',
        fields: { word: '사회', hanja: '死灰', meaning: 'cold ashes' },
      }),
      f.create('NoteUpserted', {
        note_id: 'v-con',
        deck_id: 'vocab',
        source_key: 'v-con',
        fields: { word: '갈등', hanja: '葛藤', meaning: 'conflict' },
      }),
      f.create('NoteUpserted', {
        note_id: 'i-con',
        deck_id: 'idiom',
        source_key: 'i-con',
        fields: { word: '갈등', hanja: '葛藤', meaning: 'conflict' },
      }),
    ];
    const m = await mountPanel(events);
    expect(q(m, 'duplicate-group-count').textContent).toBe('(1)');
    expect(q(m, 'duplicate-group').textContent).toContain('갈등');
    expect(q(m, 'duplicate-group').textContent).toContain('(葛藤)');

    // Unchecking "Separate by Hanja" reveals the 사회 homonym pair.
    await click(q(m, 'duplicate-distinguish-hanja'));
    expect(q(m, 'duplicate-group-count').textContent).toBe('(2)');
  });
});
