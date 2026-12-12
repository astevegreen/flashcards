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
import type { AnswerModeRenderProps } from '../../src/study/answerModes/types.ts';

const T0 = Date.UTC(2026, 4, 1, 9, 0, 0);
const DECK = 'deck-choice-stable';
const LAYOUT = 'layout:vocab-ko:recognition';
export const MEANINGS: Record<string, string> = {
  n1: 'apple',
  n2: 'banana',
  n3: 'grape',
  n4: 'strawberry',
  n5: 'melon',
  n6: 'peach',
  n7: 'plum',
  n8: 'cherry',
};

export function build(
  meanings: Record<string, string> = MEANINGS,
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

export function propsFor(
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
