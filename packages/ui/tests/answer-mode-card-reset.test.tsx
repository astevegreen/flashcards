// @vitest-environment happy-dom
// #162 leftover: ClozeMode and DrawMode drop their per-card state (the typed / tap override, the
// handwriting lookup pick) in the render that sees a new card. StudyScreen remounts the answer
// view per card today (its LazyErrorBoundary is keyed on the card and the showing), so these
// drive the view directly, the way a caller that re-renders it with a new card would.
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
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DrawLookupPanelProps } from '../src/drawing/DrawLookupPanel.tsx';
import { clozeAnswerMode } from '../src/study/answerModes/ClozeMode.tsx';
import { drawAnswerMode } from '../src/study/answerModes/DrawMode.tsx';
import type { AnswerModeRenderProps, FieldMeta } from '../src/study/answerModes/types.ts';
import { mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

// The real lookup panel needs a handwriting recognizer; this one picks a candidate on a click.
vi.mock('../src/drawing/DrawLookupPanel.tsx', () => ({
  DrawLookupPanel: (props: DrawLookupPanelProps) => (
    <div>
      <button
        type="button"
        data-testid="stub-pick"
        onClick={() => props.onSelectCandidate?.('日')}
      />
      {props.onReveal && (
        <button type="button" data-testid="stub-reveal" onClick={props.onReveal}>
          {props.revealLabel}
        </button>
      )}
    </div>
  ),
}));

const T0 = Date.UTC(2026, 10, 1);
const DECK = 'reset-deck';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

function deckState(noteTypeId: string, language: string, notes: Record<string, string>[]) {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  const events: FlashEvent[] = [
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
  return replayAllEvents(events);
}

function cardOf(state: CollectionState, key: string, layoutId: string): Card {
  const noteId = deriveNoteId(DECK, key);
  const card = [...state.cards.values()].find(
    (c) => c.note_id === noteId && c.layout_id === layoutId,
  );
  return must(card, `the ${key} card`);
}

function viewProps(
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

describe('ClozeMode', () => {
  const LAYOUT = 'layout:cloze:recognition';

  it('goes back to the layout’s tap / typed choice when handed a new card', async () => {
    const state = deckState(BUILTIN_NOTE_TYPE_IDS.CLOZE, 'ko', [
      { text: '{{c1::사과}}를 먹어요', meaning: 'I eat an apple' },
      { text: '{{c1::바나나}}를 먹어요', meaning: 'I eat a banana' },
    ]);
    const show = (key: string) =>
      clozeAnswerMode.render(viewProps(state, cardOf(state, key, LAYOUT), LAYOUT));
    mounted = await mountWithApp(show('n0'));
    const m = mounted;
    const toggle = () => must(byTestId(m, 'cloze-toggle-typed'), 'the typed toggle').textContent;
    expect(toggle()).toBe('Type Blank Answer');
    await click(byTestId(m, 'cloze-toggle-typed'));
    expect(toggle()).toBe('Switch to Flip Cloze');

    await m.rerender(show('n1'));
    expect(toggle()).toBe('Type Blank Answer');
  });
});

describe('DrawMode', () => {
  const LAYOUT = 'layout:vocab-ja:draw';

  it('drops the lookup pick when handed a new card', async () => {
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
      return { ...must(card, `a ${key} card`), layout_id: LAYOUT };
    };
    const meta = new Map<string, FieldMeta>([
      ['word', { label: 'Word', lang: 'ja', kind: 'text' }],
    ]);
    const evaluations: unknown[] = [];
    const show = (key: string) =>
      drawAnswerMode.render({
        ...viewProps(state, base(key), LAYOUT, meta),
        onEvaluateAndReveal: (e) => evaluations.push(e),
      });
    mounted = await mountWithApp(show('n0'));
    const m = mounted;
    const revealLabel = () => must(byTestId(m, 'stub-reveal'), 'the reveal button').textContent;
    expect(revealLabel()).toBe('Reveal Answer');
    await click(byTestId(m, 'stub-pick'));
    expect(revealLabel()).toBe('Reveal (picked 日)');

    await m.rerender(show('n1'));
    expect(revealLabel()).toBe('Reveal Answer');
    // The old pick is not graded against the new card either.
    await click(byTestId(m, 'stub-reveal'));
    expect(evaluations).toEqual([{ correct: false, suggestedRating: 1 }]);
  });
});
