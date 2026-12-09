// @vitest-environment happy-dom
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveCardId,
  deriveNoteId,
  replayAllEvents,
  type CollectionState,
  type FlashEvent,
} from '@flash/core';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { RubyDisplayContext } from '../src/components/RichText.tsx';
import { choiceAnswerMode } from '../src/study/answerModes/ChoiceMode.tsx';
import type { AnswerModeRenderProps } from '../src/study/answerModes/types.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = Date.UTC(2026, 4, 1, 9, 0, 0);
const DECK = 'deck-choice-stable';
const LAYOUT = 'layout:vocab-ko:recognition';
const MEANINGS: Record<string, string> = {
  n1: 'apple',
  n2: 'banana',
  n3: 'grape',
  n4: 'strawberry',
  n5: 'melon',
  n6: 'peach',
  n7: 'plum',
  n8: 'cherry',
};

function build(
  meanings: Record<string, string>,
  tagsOf: (key: string) => string[] = () => ['fruit'],
): CollectionState {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const events: FlashEvent[] = [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'Fruit',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0,
    ),
    ...Object.entries(meanings).map(([key, meaning], i) =>
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(DECK, key),
          deck_id: DECK,
          source_key: key,
          fields: { word: `w-${key}`, meaning },
          tags: tagsOf(key),
          created_order: i,
        },
        T0 + i + 1,
      ),
    ),
  ];
  return replayAllEvents(events);
}

function propsFor(
  state: CollectionState,
  { noteKey = 'n1', isRevealed = false }: { noteKey?: string; isRevealed?: boolean } = {},
): AnswerModeRenderProps {
  const card = state.cards.get(deriveCardId(deriveNoteId(DECK, noteKey), LAYOUT, 0));
  const note = card && state.notes.get(card.note_id);
  const deck = state.decks.get(DECK);
  const layout = state.layouts.get(LAYOUT);
  if (!card || !note || !deck || !layout) throw new Error('fixture is incomplete');
  return {
    state,
    card,
    note,
    deck,
    layout: { ...layout, front_fields: [] },
    noteType: undefined,
    fieldMetaByKey: new Map(),
    populatedRevealSteps: layout.reveal_steps,
    revealStep: 0,
    isRevealed,
    isFullyRevealed: isRevealed,
    hideFrontRuby: false,
    pinyinToneColors: false,
    studyDayIndex: 20_500,
    evaluation: null,
    onRevealNext: () => {},
    onEvaluateAndReveal: () => {},
  };
}

let root: Root | undefined;
let host: HTMLElement | undefined;

function options(): string[] {
  return [...(host?.querySelectorAll('[data-testid^="choice-option-"]') ?? [])].map(
    (b) => b.textContent ?? '',
  );
}

function show(props: AnswerModeRenderProps): void {
  host ??= document.body.appendChild(document.createElement('div'));
  root ??= createRoot(host);
  act(() => root?.render(createElement('div', null, choiceAnswerMode.render(props))));
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

describe('the open Choice question (§11)', () => {
  it('keeps its options when only other notes change, and rebuilds when its own note does', () => {
    show(propsFor(build(MEANINGS)));
    const before = options();
    expect(before).toHaveLength(4);

    // Every other note is edited, as a sync from another device would do.
    const edited = Object.fromEntries(
      Object.entries(MEANINGS).map(([k, v]) => [k, k === 'n1' ? v : `${v} (edited on B)`]),
    );
    show(propsFor(build(edited)));
    expect(options()).toEqual(before);

    // An edit of the card's own note is part of the question, so it rebuilds.
    show(propsFor(build({ ...edited, n1: 'a green apple' })));
    expect(options().join('|')).toContain('a green apple');
    expect(options()).not.toEqual(before);
  });

  // n1-n4 share `fruit` and n5-n8 share `red`, so n1's tags alone decide which three
  // distractors it gets: the same-tag notes come first.
  const FRUIT = new Set(['banana', 'grape', 'strawberry']);
  const RED = new Set(['melon', 'peach', 'plum', 'cherry']);
  const tagged =
    (n1Tags: string[]) =>
    (key: string): string[] => {
      if (key === 'n1') return n1Tags;
      return ['n2', 'n3', 'n4'].includes(key) ? ['fruit'] : ['red'];
    };
  const distractors = (): string[] => options().filter((o) => !o.includes('apple'));

  it('rebuilds its options on a tag-only edit of its own note', () => {
    show(propsFor(build(MEANINGS, tagged(['fruit']))));
    expect(distractors()).toHaveLength(3);
    expect(distractors().every((d) => [...FRUIT].some((f) => d.includes(f)))).toBe(true);

    // Reordering or repeating a tag is no change to the set, so the question stays put.
    const before = options();
    show(propsFor(build(MEANINGS, tagged(['fruit', 'fruit']))));
    expect(options()).toEqual(before);

    show(propsFor(build(MEANINGS, tagged(['red']))));
    expect(distractors()).toHaveLength(3);
    expect(distractors().every((d) => [...RED].some((r) => d.includes(r)))).toBe(true);
  });

  it('keeps the answered options through an edit, and rebuilds for the next card', () => {
    show(propsFor(build(MEANINGS, tagged(['fruit'])), { isRevealed: true }));
    const answered = options();

    // A tag or field edit after the answer leaves the tapped options as they were.
    show(propsFor(build(MEANINGS, tagged(['red'])), { isRevealed: true }));
    expect(options()).toEqual(answered);
    show(
      propsFor(build({ ...MEANINGS, n1: 'a green apple' }, tagged(['red'])), { isRevealed: true }),
    );
    expect(options()).toEqual(answered);

    // Back to unanswered (an undo), the edits show.
    show(propsFor(build({ ...MEANINGS, n1: 'a green apple' }, tagged(['red']))));
    expect(options().join('|')).toContain('a green apple');
    expect(distractors().every((d) => [...RED].some((r) => d.includes(r)))).toBe(true);

    // A new card always gets its own options, even if it arrives still marked revealed.
    show(propsFor(build(MEANINGS, tagged(['fruit'])), { noteKey: 'n5', isRevealed: true }));
    expect(options().join('|')).toContain('melon');
    expect(options()).toHaveLength(4);
  });
});

describe('long Choice options on short phones', () => {
  it('clamps option text to two lines and keeps the full text in the tooltip', () => {
    const long =
      'a very long meaning that goes on and on and on and on and on and on and on and on';
    show(propsFor(build({ ...MEANINGS, n1: long })));
    const buttons = [...(host?.querySelectorAll('[data-testid^="choice-option-"]') ?? [])].filter(
      (b) => b.tagName === 'BUTTON',
    );
    const correct = buttons.find((b) => b.getAttribute('data-correct') === 'true');
    expect(correct?.getAttribute('title')).toBe(long);
    const text = correct?.querySelector('[data-testid^="choice-text-"]');
    expect(text?.className).toContain('line-clamp-2');
    // The accessible name is still the whole text (clamping is visual only).
    expect(correct?.textContent).toContain(long);
  });
});

describe('Choice option tooltips show what the card shows', () => {
  const titleOfCorrect = (): string | null | undefined =>
    [...(host?.querySelectorAll('button[data-testid^="choice-option-"]') ?? [])]
      .find((b) => b.getAttribute('data-correct') === 'true')
      ?.getAttribute('title');

  it('drops ruby brackets and rich-text markup, and follows the ruby display', () => {
    const state = build({ ...MEANINGS, n1: '{b:漢字[かんじ]} word' });
    show(propsFor(state));
    expect(titleOfCorrect()).toBe('漢字 word');

    host ??= document.body.appendChild(document.createElement('div'));
    root ??= createRoot(host);
    act(() =>
      root?.render(
        createElement(
          RubyDisplayContext.Provider,
          { value: 'readings' },
          choiceAnswerMode.render(propsFor(state)),
        ),
      ),
    );
    expect(titleOfCorrect()).toBe('かんじ word');
  });
});
