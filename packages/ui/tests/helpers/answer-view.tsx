// Shared by the answer-mode card-switch tests: a one-deck collection, the props that render an
// answer view directly, and a stand-in for the handwriting lookup panel.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  replayAllEvents,
  type Card,
  type CollectionState,
  type FlashEvent,
} from '@flash/core';
import type { DrawLookupPanelProps } from '../../src/drawing/DrawLookupPanel.tsx';
import type { AnswerModeRenderProps, FieldMeta } from '../../src/study/answerModes/types.ts';
import { must } from './app-harness.tsx';

const T0 = Date.UTC(2026, 10, 1);
export const DECK = 'reset-deck';
export const DRAW_LAYOUT = 'layout:vocab-ja:draw';

export function deckEvents(
  noteTypeId: string,
  language: string,
  notes: Record<string, string>[],
): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  return [
    f.create(
      'DeckCreated',
      { deck_id: DECK, name: 'Reset', note_type_id: noteTypeId, language, created_at: T0 },
      T0,
    ),
    ...notes.map((fields, i) =>
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(DECK, `n${i}`),
          deck_id: DECK,
          source_key: `n${i}`,
          fields,
          tags: [],
          created_order: i,
        },
        T0 + i + 1,
      ),
    ),
  ];
}

export const deckState = (
  noteTypeId: string,
  language: string,
  notes: Record<string, string>[],
): CollectionState => replayAllEvents(deckEvents(noteTypeId, language, notes));

export function cardOf(state: CollectionState, key: string, layoutId: string): Card {
  const noteId = deriveNoteId(DECK, key);
  const card = [...state.cards.values()].find(
    (c) => c.note_id === noteId && c.layout_id === layoutId,
  );
  return must(card, `the ${key} card`);
}

export function viewProps(
  state: CollectionState,
  card: Card,
  layoutId: string,
  fieldMetaByKey: ReadonlyMap<string, FieldMeta> = new Map(),
): AnswerModeRenderProps {
  const layout = must(state.layouts.get(layoutId), 'layout');
  return {
    state,
    card,
    note: must(state.notes.get(card.note_id), 'note'),
    deck: must(state.decks.get(DECK), 'deck'),
    layout,
    noteType: state.noteTypes.get(layout.note_type_id),
    fieldMetaByKey,
    populatedRevealSteps: layout.reveal_steps,
    revealStep: 0,
    isRevealed: false,
    isFullyRevealed: false,
    hideFrontRuby: false,
    pinyinToneColors: false,
    studyDayIndex: 20_500,
    evaluation: null,
    onRevealNext: () => {},
    onEvaluateAndReveal: () => {},
  };
}

/**
 * Two Japanese notes set to Draw → Lookup, both answers starting with 日. `show(key, extra)` gives
 * the props for that note's card.
 */
export function drawLookupFixture() {
  const replayed = deckState(BUILTIN_NOTE_TYPE_IDS.VOCAB_JA, 'ja', [
    { word: '日本', reading: 'にほん', meaning: 'Japan' },
    { word: '日記', reading: 'にっき', meaning: 'diary' },
  ]);
  const state: CollectionState = {
    ...replayed,
    preferences: { ...replayed.preferences, drawing_modes: { ja: 'lookup' } },
  };
  // The Draw layout ships disabled, so it has no cards: stand two in from another layout.
  const base = (key: string): Card => {
    const noteId = deriveNoteId(DECK, key);
    const card = [...state.cards.values()].find((c) => c.note_id === noteId);
    return { ...must(card, `a ${key} card`), layout_id: DRAW_LAYOUT };
  };
  const meta = new Map<string, FieldMeta>([['word', { label: 'Word', lang: 'ja', kind: 'text' }]]);
  return (key: string, extra: Partial<AnswerModeRenderProps> = {}): AnswerModeRenderProps => ({
    ...viewProps(state, base(key), DRAW_LAYOUT, meta),
    ...extra,
  });
}

/**
 * Stands in for DrawLookupPanel, which needs a handwriting recognizer: one button picks 日, one
 * reports 日 as the recognizer's candidate. Unlike the real panel it reports nothing on mount.
 */
export function StubDrawLookupPanel(props: Readonly<DrawLookupPanelProps>) {
  return (
    <div>
      <button
        type="button"
        data-testid="stub-pick"
        onClick={() => props.onSelectCandidate?.('日')}
      />
      <button
        type="button"
        data-testid="stub-candidates"
        onClick={() => props.onCandidatesChange?.([{ character: '日', score: 1, strokeCount: 4 }])}
      />
      {props.onReveal && (
        <button type="button" data-testid="stub-reveal" onClick={props.onReveal}>
          {props.revealLabel}
        </button>
      )}
    </div>
  );
}
