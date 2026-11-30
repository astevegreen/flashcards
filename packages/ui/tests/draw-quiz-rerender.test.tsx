// @vitest-environment happy-dom
// The graded stroke quiz keeps its progress while the same card is on screen (issue #175). The
// study screen re-renders for many reasons, the reveal at the end of the quiz among them, and each
// render hands the quiz a new `characters` array. `hanzi-writer` needs a real SVG, so it is replaced
// by a writer that records each quiz's callbacks.
import {
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
  type Layout,
  type NoteType,
} from '@flash/core';
import type { HanziStrokeData, StrokeDataProvider } from '@flash/platform';
import type { QuizOptions } from 'hanzi-writer';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const quizzes = vi.hoisted(() => [] as { char: string; options: unknown }[]);
vi.mock('hanzi-writer', () => ({
  default: {
    create: (_target: unknown, char: string) => ({
      quiz: async (options: unknown) => {
        quizzes.push({ char, options });
      },
      cancelQuiz: () => undefined,
      showOutline: async () => undefined,
      hideOutline: async () => undefined,
      animateCharacter: async () => undefined,
      highlightStroke: async () => undefined,
    }),
  },
}));

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  quizzes.length = 0;
});

const T0 = Date.UTC(2026, 4, 1, 9, 0, 0);

const NOTE_TYPE: NoteType = {
  id: 'nt-draw',
  name: 'Draw',
  fields: [
    { key: 'meaning', label: 'Meaning', kind: 'text', lang: 'en', sortKey: true },
    { key: 'word', label: 'Word', kind: 'text', lang: 'zh-Hans' },
  ],
};

const LAYOUT: Layout = {
  id: 'layout:draw',
  note_type_id: NOTE_TYPE.id,
  name: 'Draw',
  front_fields: ['meaning'],
  reveal_steps: [['word']],
  answer_mode: 'draw',
  answer_field: 'word',
  hide_furigana_on_front: false,
  enabled: true,
};

/** A Chinese deck with one draw card per word, in order. */
function drawEvents(words: readonly string[]): FlashEvent[] {
  const f = createEventFactory('dev-draw', 0, createHlcState('dev-draw', T0));
  const deckId = 'deck-draw';
  return [
    f.create('NoteTypeChanged', { note_type: NOTE_TYPE }, T0),
    f.create('LayoutChanged', { layout: LAYOUT }, T0),
    f.create(
      'DeckCreated',
      {
        deck_id: deckId,
        name: 'Draw',
        note_type_id: NOTE_TYPE.id,
        language: 'zh-Hans',
        created_at: T0,
      },
      T0,
    ),
    ...words.map((word, i) =>
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(deckId, `n${i}`),
          deck_id: deckId,
          source_key: `n${i}`,
          fields: { meaning: `meaning ${i}`, word },
          tags: [],
          created_order: i,
        },
        T0 + i,
      ),
    ),
  ];
}

const STROKES: HanziStrokeData = { strokes: ['M 0 0', 'M 1 1'], medians: [[], []] };

/** Flushes React until `read` returns something, or fails after 10 s (lazy chunks). */
async function waitFor<T>(read: () => T | null | undefined, what: string): Promise<T> {
  const deadline = performance.now() + 10_000;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await flush(1);
  }
}

async function studyDraw(words: readonly string[]) {
  const getCharacterData = vi.fn(async () => STROKES);
  const provider = {
    getCharacterData,
    precacheCharacters: async () => undefined,
  } as unknown as StrokeDataProvider;
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    platform: createTestPlatform(createMemoryStorage(), {
      getStrokeDataProvider: async () => provider,
    }),
    initialEvents: drawEvents(words),
  });
  const m = mounted;
  const panel = () => byTestId(m, 'draw-quiz-panel');
  /** The callbacks of the latest quiz, once the `count`th quiz has started. */
  const quiz = async (count: number) => {
    await waitFor(() => (quizzes.length >= count ? true : null), `quiz ${count}`);
    expect(quizzes).toHaveLength(count);
    return must(quizzes.at(-1)).options as Required<QuizOptions>;
  };
  return {
    m,
    getCharacterData,
    quiz,
    mistakes: () => panel()?.getAttribute('data-mistakes'),
    status: () => byTestId(m, 'draw-quiz-status')?.textContent,
    /** The study screen renders again with the same card on it. */
    rerender: () => m.rerender(<StudyScreen onOpenLibrary={() => {}} />),
  };
}

const stroke = (strokeNum: number, strokesRemaining: number) =>
  ({ strokeNum, strokesRemaining }) as Parameters<Required<QuizOptions>['onCorrectStroke']>[0];

describe('DrawQuizPanel under StudyScreen re-renders', () => {
  it('keeps the mistakes of a quiz in progress, and suggests from them', async () => {
    const study = await studyDraw(['人']);
    const first = await study.quiz(1);
    await act(async () => first.onMistake(stroke(0, 2)));
    await act(async () => first.onMistake(stroke(0, 2)));
    expect(study.mistakes()).toBe('2');

    await study.rerender();
    expect(study.mistakes()).toBe('2');
    expect(study.status()).toBe('Mistake on stroke 1 (mistakes: 2)');

    // A third mistake counts on top of the two, so the quiz suggests Again.
    await act(async () => first.onMistake(stroke(0, 2)));
    await act(async () => first.onComplete({ character: '人', totalMistakes: 3 }));
    expect(study.status()).toBe('Complete · 3 mistakes → Suggested: Again');
  }, 30_000);

  it('keeps the finished quiz when completing it reveals the card', async () => {
    const study = await studyDraw(['人']);
    const first = await study.quiz(1);
    await act(async () => first.onMistake(stroke(0, 2)));
    await act(async () => first.onComplete({ character: '人', totalMistakes: 1 }));
    await flush();

    expect(byTestId(study.m, 'rating-bar')).not.toBeNull();
    expect(study.status()).toBe('Complete · 1 mistake → Suggested: Good');
    expect(study.mistakes()).toBe('1');
  }, 30_000);

  it('stays on the later character of a word', async () => {
    const study = await studyDraw(['学习']);
    const first = await study.quiz(1);
    await act(async () => first.onMistake(stroke(0, 2)));
    await act(async () => first.onComplete({ character: '学', totalMistakes: 1 }));
    const second = await study.quiz(2);
    expect(must(quizzes.at(-1)).char).toBe('习');

    await study.rerender();
    await flush();
    expect(byTestId(study.m, 'draw-char-pill-0')?.textContent).toBe('学');
    expect(byTestId(study.m, 'draw-char-pill-1')?.textContent).toBe('#2');

    await act(async () => second.onComplete({ character: '习', totalMistakes: 0 }));
    await flush();
    expect(study.status()).toBe('Complete · 1 mistake → Suggested: Good');
    expect(byTestId(study.m, 'draw-char-pill-1')?.textContent).toBe('习');
    expect(study.getCharacterData).toHaveBeenCalledTimes(2);
    expect(quizzes).toHaveLength(2);
  }, 30_000);

  it('starts the second quiz of a word that repeats a character back to back', async () => {
    const study = await studyDraw(['妈妈']);
    const first = await study.quiz(1);
    await act(async () => first.onMistake(stroke(0, 2)));
    await act(async () => first.onComplete({ character: '妈', totalMistakes: 1 }));
    const second = await study.quiz(2);
    expect(must(quizzes.at(-1)).char).toBe('妈');
    expect(byTestId(study.m, 'draw-char-pill-0')?.textContent).toBe('妈');
    expect(byTestId(study.m, 'rating-bar')).toBeNull();

    await act(async () => second.onComplete({ character: '妈', totalMistakes: 0 }));
    await flush();
    expect(study.status()).toBe('Complete · 1 mistake → Suggested: Good');
    expect(byTestId(study.m, 'draw-char-pill-1')?.textContent).toBe('妈');
    expect(quizzes).toHaveLength(2);
  }, 30_000);

  it('starts a fresh quiz for the next card, and again for a card brought back by Undo', async () => {
    const study = await studyDraw(['人', '大']);
    const first = await study.quiz(1);
    await act(async () => first.onMistake(stroke(0, 2)));
    await act(async () => first.onComplete({ character: '人', totalMistakes: 1 }));
    await flush();
    await click(byTestId(study.m, 'rate-good'));

    const second = await study.quiz(2);
    expect(must(quizzes.at(-1)).char).toBe('大');
    expect(study.mistakes()).toBe('0');
    await act(async () => second.onComplete({ character: '大', totalMistakes: 0 }));
    expect(study.status()).toBe('Complete · 0 mistakes → Suggested: Easy');

    const undo = study.m.container.querySelector('button[title^="Undo last review"]');
    await click(undo);
    await study.quiz(3);
    expect(must(quizzes.at(-1)).char).toBe('人');
    expect(study.mistakes()).toBe('0');
    expect(byTestId(study.m, 'rating-bar')).toBeNull();
  }, 30_000);
});
