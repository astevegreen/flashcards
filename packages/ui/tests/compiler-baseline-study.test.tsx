// @vitest-environment happy-dom
// Initial-bundle files cleared from REACT_COMPILER_BASELINE (follow-ups #108, third batch). The
// study screen's per-card reset and the answer modes' card resets used to run in effects after
// commit and now run in the render that sees the new card; the backup reminder reads a `now` that
// ticks when it falls due instead of the clock in every render. These pin what must not change:
// a new card or showing is never committed revealed, answers are timed from when a card showed,
// typed input clears for a new card and re-grades on a preference change, and the reminder shows
// once seven days pass even with nothing else re-rendering it.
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
import { act, useLayoutEffect, useRef, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellNotices } from '../src/layout/ShellNotices.tsx';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { useApp } from '../src/state/AppContext.tsx';
import { choiceAnswerMode } from '../src/study/answerModes/ChoiceMode.tsx';
import TypedAnswerPanel from '../src/study/answerModes/TypedAnswerPanel.tsx';
import type { AnswerModeRenderProps } from '../src/study/answerModes/types.ts';
import {
  advance,
  flush,
  mountWithApp,
  must,
  sampleEvents,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const byTestId = <T extends Element = HTMLElement>(m: Mounted, id: string): T | null =>
  m.container.querySelector<T>(`[data-testid="${id}"]`);

async function click(el: Element | null): Promise<void> {
  await act(async () => {
    must(el, 'element to click').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** Flushes React until `read` returns something, or fails after `timeoutMs` (lazy chunks). */
async function waitFor<T>(read: () => T | null | undefined, what: string, timeoutMs = 10_000) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await flush(1);
  }
}

/**
 * Calls `onCommit` in every commit the provider renders in, after its siblings' layout effects: a
 * reset that used to wait for StudyScreen's layout effect shows up here as the intermediate commit.
 */
function CommitProbe({ onCommit }: { onCommit: () => void }) {
  useApp();
  useLayoutEffect(() => onCommit());
  return null;
}

describe('StudyScreen per-card reset', () => {
  it('never commits a card switched in without a rating with the previous reveal step', async () => {
    const commits: boolean[] = [];
    let record = false;
    const onCommit = () => {
      if (record && mounted) commits.push(byTestId(mounted, 'rating-bar') !== null);
    };
    mounted = await mountWithApp(
      <>
        <StudyScreen onOpenLibrary={() => {}} />
        <CommitProbe onCommit={onCommit} />
      </>,
      { initialEvents: sampleEvents() },
    );
    const m = mounted;
    const [first, second] = [...m.app().state.decks.keys()];
    await act(async () => m.app().setActiveDeckId(must(first, 'a sample deck')));
    await click(await waitFor(() => byTestId(m, 'reveal-button'), 'the reveal button'));
    expect(byTestId(m, 'rating-bar')).not.toBeNull();

    // Another deck chosen elsewhere (Library "Study"): its first card arrives with no rating.
    record = true;
    await act(async () => m.app().setActiveDeckId(must(second, 'a second sample deck')));
    record = false;
    expect(commits.length).toBeGreaterThan(0);
    expect(commits).not.toContain(true);
    expect(byTestId(m, 'reveal-button')).not.toBeNull();
  }, 30_000);

  it('times each answer from the commit that showed the card, after a rating and an undo', async () => {
    let clock = Date.UTC(2026, 10, 20, 9, 0, 0);
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await act(async () => m.app().setActiveDeckId([...m.app().state.decks.keys()][0]));
    const reveal = () => waitFor(() => byTestId(m, 'reveal-button'), 'the reveal button');

    clock += 1_000;
    await click(await reveal());
    clock += 1_500;
    await click(byTestId(m, 'rate-good'));
    expect(must(m.app().undoStack.at(-1)).review.duration_ms).toBe(2_500);

    // The next card shows unrevealed; its time starts when it was shown, not at mount.
    expect(byTestId(m, 'rating-bar')).toBeNull();
    clock += 700;
    await click(await reveal());
    await click(byTestId(m, 'rate-good'));
    expect(must(m.app().undoStack.at(-1)).review.duration_ms).toBe(700);

    // Undo brings the card back unrevealed and restarts its time.
    const undo = must(
      m.container.querySelector('button[title^="Undo last review"]'),
      'the Undo button',
    );
    await click(undo);
    expect(byTestId(m, 'rating-bar')).toBeNull();
    clock += 300;
    await click(await reveal());
    await click(byTestId(m, 'rate-good'));
    expect(must(m.app().undoStack.at(-1)).review.duration_ms).toBe(300);
  }, 30_000);
});

describe('ShellNotices backup reminder', () => {
  it('shows once seven days pass since the last backup, with nothing else re-rendering it', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    vi.setSystemTime(Date.UTC(2026, 10, 1, 9, 0, 0));
    mounted = await mountWithApp(<ShellNotices onSelectTab={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    const reminder = () =>
      [...m.container.querySelectorAll('[role="status"]')].find((el) =>
        el.textContent?.includes('Back up your collection'),
      );
    // An act() commits one tick, and each tick schedules the next: step at most an hour at a time,
    // then let the tick the last step scheduled run.
    const passTime = async (ms: number) => {
      for (let left = ms; left > 0; left -= HOUR_MS) await advance(Math.min(left, HOUR_MS));
      await advance(0);
    };
    await act(async () => m.app().markBackupCompleted());
    await flush();
    expect(reminder()).toBeUndefined();

    await passTime(7 * DAY_MS - 60_000);
    expect(reminder()).toBeUndefined();
    await passTime(61_000);
    expect(reminder()).toBeDefined();

    // Dismissing hides it for another seven days.
    await click(
      must(
        [...must(reminder()).querySelectorAll('button')].find((b) => b.textContent === 'Dismiss'),
        'Dismiss',
      ),
    );
    await flush();
    expect(reminder()).toBeUndefined();
    await passTime(7 * DAY_MS - 60_000);
    expect(reminder()).toBeUndefined();
    await passTime(61_000);
    expect(reminder()).toBeDefined();
  }, 30_000);
});

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const T0 = Date.UTC(2026, 4, 1, 9, 0, 0);
const DECK = 'deck-compiler-study';
const LAYOUT = 'layout:vocab-ko:recognition';
const MEANINGS = ['apple', 'banana', 'grape', 'strawberry', 'melon', 'peach'];

function fruitState(): CollectionState {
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
    ...MEANINGS.map((meaning, i) =>
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(DECK, `n${i}`),
          deck_id: DECK,
          source_key: `n${i}`,
          fields: { word: `w-${i}`, meaning },
          tags: ['fruit'],
          created_order: i,
        },
        T0 + i + 1,
      ),
    ),
  ];
  return replayAllEvents(events);
}

function choiceProps(
  state: CollectionState,
  key: string,
  isRevealed: boolean,
  onEvaluateAndReveal: AnswerModeRenderProps['onEvaluateAndReveal'] = () => {},
): AnswerModeRenderProps {
  const card = must(state.cards.get(deriveCardId(deriveNoteId(DECK, key), LAYOUT, 0)), 'card');
  const note = must(state.notes.get(card.note_id), 'note');
  const layout = must(state.layouts.get(LAYOUT), 'layout');
  return {
    state,
    card,
    note,
    deck: must(state.decks.get(DECK), 'deck'),
    layout: { ...layout, front_fields: [] },
    noteType: undefined,
    fieldMetaByKey: new Map(),
    populatedRevealSteps: layout.reveal_steps,
    revealStep: isRevealed ? 1 : 0,
    isRevealed,
    isFullyRevealed: isRevealed,
    hideFrontRuby: false,
    pinyinToneColors: false,
    studyDayIndex: 20_500,
    evaluation: null,
    onRevealNext: () => {},
    onEvaluateAndReveal,
  };
}

/** Records the markup of its children at each commit it renders in, before passive effects. */
function Commits({ children, record }: { children: ReactNode; record: (html: string) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    record(ref.current?.innerHTML ?? '');
  });
  return <div ref={ref}>{children}</div>;
}

describe('ChoiceMode', () => {
  it('drops a wrong pick when the same view is handed a new card', async () => {
    const state = fruitState();
    const seen: string[] = [];
    const show = (props: AnswerModeRenderProps) => (
      <Commits record={(html) => seen.push(html)}>{choiceAnswerMode.render(props)}</Commits>
    );
    mounted = await mountWithApp(show(choiceProps(state, 'n0', false)));
    const m = mounted;
    const wrong = must(
      m.container.querySelector('[data-testid^="choice-option-"][data-correct="false"]'),
      'a wrong option',
    );
    await click(wrong);
    await m.rerender(show(choiceProps(state, 'n0', true)));
    expect(m.container.innerHTML).toContain('border-rose-500');

    // Every other card, still revealed: none may show the old pick as a wrong answer.
    for (const key of ['n1', 'n2', 'n3', 'n4', 'n5']) {
      seen.length = 0;
      await m.rerender(show(choiceProps(state, key, true)));
      expect(seen.some((html) => html.includes('border-rose-500'))).toBe(false);
    }
  });
});

describe('TypedAnswerPanel', () => {
  it('clears the input in the first commit for a new card', async () => {
    const seen: string[] = [];
    const show = (cardId: string) => (
      <Commits record={(html) => seen.push(html)}>
        <TypedAnswerPanel
          cardId={cardId}
          expectedRaw="사과"
          lang="ko"
          isRevealed={false}
          onEvaluateAndReveal={() => {}}
        />
      </Commits>
    );
    mounted = await mountWithApp(show('card-a'));
    const m = mounted;
    const input = () => must(byTestId<HTMLInputElement>(m, 'typed-answer-input'), 'the input');
    await typeInto(input(), '사');
    expect(input().value).toBe('사');

    seen.length = 0;
    await m.rerender(show('card-b'));
    expect(input().value).toBe('');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((html) => !html.includes('value="사"'))).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it('re-grades a revealed answer when the tone preference flips', async () => {
    const show = (isRevealed: boolean) => (
      <TypedAnswerPanel
        cardId="card-zh"
        expectedRaw="mā"
        lang="zh-Hans"
        isRevealed={isRevealed}
        onEvaluateAndReveal={() => {}}
      />
    );
    mounted = await mountWithApp(show(false));
    const m = mounted;
    await typeInto(must(byTestId<HTMLInputElement>(m, 'typed-answer-input'), 'the input'), 'ma');
    await click(byTestId(m, 'typed-answer-submit'));
    await m.rerender(show(true));
    const feedback = () => must(byTestId(m, 'typed-answer-feedback'), 'the feedback').textContent;
    const strict = feedback();

    await act(async () => m.app().updatePreferences({ zh_ignore_tones: true }));
    expect(feedback()).not.toBe(strict);
    await act(async () => m.app().updatePreferences({ zh_ignore_tones: false }));
    expect(feedback()).toBe(strict);
  });
});
