// @vitest-environment happy-dom
// "Add card": the note editor opened empty from a deck row (Decks) or from Library. Save appends one
// NoteUpserted for the right deck, which replay turns into a new card; an all-blank note is
// refused and a same-deck duplicate is only warned about.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
  type Note,
} from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowseScreen } from '../src/screens/BrowseScreen.tsx';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { DECK, deckEvents } from './helpers/answer-view.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
  localStorage.clear();
});

/** Flushes React until `assertion` passes (lazy chunks). */
const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

const OTHER_DECK = 'other-deck';

/** One Korean vocabulary deck with 사과 and 바나나, and an empty Japanese deck. */
function collection(): FlashEvent[] {
  const f = createEventFactory('dev-b', 0, createHlcState('dev-b', Date.UTC(2026, 10, 2)));
  return [
    ...deckEvents(BUILTIN_NOTE_TYPE_IDS.VOCAB_KO, 'ko', [
      { word: '사과', meaning: 'apple' },
      { word: '바나나', meaning: 'banana' },
    ]),
    f.create('DeckCreated', {
      deck_id: OTHER_DECK,
      name: 'Japanese words',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_JA,
      language: 'ja',
    }),
  ];
}

/** The notes the collection did not start with (its fixture notes are `n0`, `n1`). */
const typedNotes = (m: Mounted): Note[] =>
  [...m.app().state.notes.values()].filter((n) => !/^n\d$/.test(n.source_key));

/** The open editor (Library keeps a closed Edit Note dialog mounted beside it). */
const openDialog = (m: Mounted) => m.container.querySelector<HTMLDialogElement>('dialog[open]');

const field = (m: Mounted, key: string) =>
  must(byTestId<HTMLInputElement>(m, `field-input-${key}`), `the ${key} input`);

async function submit(m: Mounted): Promise<void> {
  const form = must(m.container.querySelector('dialog[open] form'), 'the editor form');
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

describe('Add card', () => {
  it('from a deck row: validates, creates new cards in that deck, and adds another', async () => {
    const storage = createMemoryStorage();
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      platform: createTestPlatform(storage),
      initialEvents: collection(),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);

    await click(byTestId(m, `add-card-${DECK}`));
    const dialog = await settle(() => must(openDialog(m), 'the dialog'));
    expect(dialog.querySelector('h2')?.textContent).toBe('Add Card');
    expect(byTestId(m, 'archive-note-btn')).toBeNull();
    // The Korean note type's fields, empty; the Recognition front (Word) is marked required.
    expect(field(m, 'word').value).toBe('');
    expect(field(m, 'meaning').value).toBe('');
    expect(field(m, 'word').closest('label')?.textContent).toContain('*');
    expect(field(m, 'meaning').closest('label')?.textContent).not.toContain('*');

    // Every required field empty: refused, nothing written.
    await typeInto(field(m, 'meaning'), 'tree');
    await submit(m);
    expect(byTestId(m, 'add-note-error')?.textContent).toBe('Fill in at least one of: Word.');
    expect(typedNotes(m)).toHaveLength(0);

    // Save and add another: the note is created and the editor clears for the next card,
    // keeping the tags.
    const tags = must(
      m.container.querySelector<HTMLInputElement>(
        'dialog[open] input[placeholder="topik-1, verbs"]',
      ),
      'the tags input',
    );
    await typeInto(field(m, 'word'), '나무');
    await typeInto(tags, 'nature');
    await click(byTestId(m, 'add-note-save-another'));
    const [tree] = typedNotes(m);
    expect(tree).toMatchObject({
      deck_id: DECK,
      tags: ['nature'],
      fields: { word: '나무', meaning: 'tree' },
      provenance: { source: 'user', reviewed: true },
      archived: false,
    });
    const treeCards = [...(m.app().state.cardIdsByNote.get(must(tree).id) ?? [])].map((id) =>
      m.app().state.cards.get(id),
    );
    expect(treeCards).toHaveLength(1);
    expect(treeCards[0]?.schedule.reps).toBe(0);
    expect(byTestId(m, 'add-note-error')).toBeNull();
    expect(byTestId(m, 'add-note-status')?.textContent).toContain('Card added to Reset');
    await settle(() => expect(field(m, 'word').value).toBe(''));
    expect(openDialog(m)?.open).toBe(true);
    expect(tags.value).toBe('nature');

    // A refusal replaces the "Card added" line rather than showing beside it.
    await submit(m);
    expect(byTestId(m, 'add-note-error')).not.toBeNull();
    expect(byTestId(m, 'add-note-status')).toBeNull();

    // An exact duplicate of a note in the deck is warned about, not refused.
    expect(byTestId(m, 'add-note-duplicate-warning')).toBeNull();
    await typeInto(field(m, 'word'), ' 사과 ');
    expect(byTestId(m, 'add-note-duplicate-warning')?.textContent).toContain(
      'Reset already has a card with this word',
    );
    await submit(m);
    await settle(() => expect(openDialog(m)).toBeNull());
    // Stored trimmed.
    expect(typedNotes(m).map((n) => n.fields['word'])).toEqual(
      expect.arrayContaining(['나무', '사과']),
    );
    expect(typedNotes(m).every((n) => n.deck_id === DECK)).toBe(true);

    // Both creations were appended to storage as NoteUpserted events.
    await settle(() => {
      const upserts = storage.appended
        .flat()
        .filter((e) => e.type === 'NoteUpserted' && e.device === 'test-device');
      expect(upserts).toHaveLength(2);
    });
  }, 30_000);

  it('from Library with All Decks: picks a deck first, then uses that deck’s note type', async () => {
    mounted = await mountWithApp(<BrowseScreen />, { initialEvents: collection() });
    const m = mounted;
    await whenLaunchCheckDone(10_000);

    await click(byTestId(m, 'browse-add-card'));
    const picker = await settle(() =>
      must(byTestId<HTMLSelectElement>(m, 'add-note-deck-select'), 'the deck picker'),
    );
    // Decks by name: Japanese words, then Reset.
    expect([...picker.options].map((o) => o.value)).toEqual([OTHER_DECK, DECK]);
    await act(async () => {
      picker.value = OTHER_DECK;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // Japanese vocabulary has a Reading field the Korean type does not.
    expect(byTestId(m, 'field-input-reading')).not.toBeNull();
    await typeInto(field(m, 'word'), '木');
    await typeInto(field(m, 'reading'), 'き');
    await submit(m);
    await settle(() => expect(openDialog(m)).toBeNull());
    expect(typedNotes(m)).toMatchObject([
      { deck_id: OTHER_DECK, fields: { word: '木', reading: 'き' } },
    ]);

    // The picker remembers the last deck added to.
    await click(byTestId(m, 'browse-add-card'));
    const again = await settle(() =>
      must(byTestId<HTMLSelectElement>(m, 'add-note-deck-select'), 'the deck picker'),
    );
    expect(again.value).toBe(OTHER_DECK);
  }, 30_000);

  it('from Library with a deck chosen: no picker, adds to that deck', async () => {
    mounted = await mountWithApp(<BrowseScreen initialDeckId={DECK} />, {
      initialEvents: collection(),
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);

    await click(byTestId(m, 'browse-add-card'));
    await settle(() => must(openDialog(m), 'the dialog'));
    expect(byTestId(m, 'add-note-deck-select')).toBeNull();
    expect(byTestId(m, 'add-note-linked-notice')).toBeNull();
    await typeInto(field(m, 'word'), '꽃');
    await submit(m);
    await settle(() => expect(openDialog(m)).toBeNull());
    expect(typedNotes(m)).toMatchObject([{ deck_id: DECK, fields: { word: '꽃' } }]);
  }, 30_000);

  it('on a deck that updates from a source, says a typed card may be archived', async () => {
    const f = createEventFactory('dev-c', 0, createHlcState('dev-c', Date.UTC(2026, 10, 3)));
    const linked = f.create('DeckCreated', {
      deck_id: 'linked-deck',
      name: 'From a package',
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      source: { kind: 'package', package_id: 'pkg.test' },
    });
    mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
      initialEvents: [linked],
    });
    const m = mounted;
    await whenLaunchCheckDone(10_000);

    await click(byTestId(m, 'add-card-linked-deck'));
    const notice = await settle(() => must(byTestId(m, 'add-note-linked-notice'), 'the notice'));
    expect(notice.textContent).toContain('may be archived');
  }, 30_000);
});
