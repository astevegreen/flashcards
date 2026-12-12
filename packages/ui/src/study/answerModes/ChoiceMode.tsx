import { generateChoiceOptions } from '@flash/core/choice';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { RichText, RubyDisplayContext } from '../../components/RichText.tsx';
import { compareCodeUnits, stripRichText, stripRuby, type Layout, type Note } from '@flash/core';
import { RevealedAnswer } from './AnswerShell.tsx';
import { FrontFields } from './FrontFields.tsx';
import type { AnswerModePlugin, AnswerModeRenderProps } from './types.ts';

/**
 * When a Choice card rebuilds its options (§11 nit): a new card or study day, an edit of this
 * card's own fields or tags (tags pick the same-tag distractors first), or a change to the
 * layout's answer field, first reveal step or ruby display. Tags count as a set, so reordering
 * them changes nothing. Other notes are left out on purpose: a sync mid-question must not
 * reshuffle the distractors.
 */
export function choiceQuestionKey(
  cardId: string,
  studyDayIndex: number,
  note: Pick<Note, 'fields' | 'tags'>,
  layout: Pick<Layout, 'answer_field' | 'reveal_steps' | 'ruby_display'>,
): string {
  return JSON.stringify([
    cardId,
    studyDayIndex,
    note.fields,
    [...new Set(note.tags)].sort(compareCodeUnits),
    layout.answer_field ?? null,
    layout.reveal_steps[0] ?? [],
    layout.ruby_display ?? null,
  ]);
}

/** Plain-text length past which an option may clamp at two lines and gets a "More" toggle. */
const LONG_OPTION_CHARS = 36;

function ChoiceModeView(props: AnswerModeRenderProps) {
  const {
    state,
    card,
    note,
    layout,
    isRevealed,
    pinyinToneColors,
    studyDayIndex,
    onEvaluateAndReveal,
  } = props;
  const rubyDisplay = useContext(RubyDisplayContext);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  // A new card drops the old selection in the same render it arrives.
  const [selectionCardId, setSelectionCardId] = useState(card.id);
  if (selectionCardId !== card.id) {
    setSelectionCardId(card.id);
    setSelectedOptionId(null);
  }

  // Not on every state change: a sync that lands mid-question would reshuffle the distractors.
  // Once answered, the options stay as tapped until the next card, so a late edit can't drop
  // the chosen option's highlight and feedback.
  const liveKey = choiceQuestionKey(card.id, studyDayIndex, note, layout);
  const [shown, setShown] = useState({ cardId: card.id, key: liveKey });
  if (shown.key !== liveKey && (shown.cardId !== card.id || !isRevealed)) {
    setShown({ cardId: card.id, key: liveKey });
  }
  const questionKey = shown.cardId === card.id ? shown.key : liveKey;
  const question = useMemo(
    () => generateChoiceOptions(state, card, studyDayIndex),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [questionKey],
  );

  const handleSelectOption = useCallback(
    (optionId: string, isCorrect: boolean) => {
      if (isRevealed) return;
      setSelectedOptionId(optionId);
      onEvaluateAndReveal({
        correct: isCorrect,
        suggestedRating: isCorrect ? 3 : 1,
      });
    },
    [isRevealed, onEvaluateAndReveal],
  );

  // Keyboard shortcuts `1`..`4` to select choices while unrevealed (§5.2)
  useEffect(() => {
    if (isRevealed || question.options.length < 2) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey)
        return;
      if (e.target instanceof HTMLElement) {
        const tag = e.target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          e.target.isContentEditable ||
          e.target.closest('dialog[open]')
        ) {
          return;
        }
      }
      const idx = Number(e.key) - 1;
      if (Number.isInteger(idx) && idx >= 0 && idx < question.options.length) {
        const opt = question.options[idx];
        if (opt) {
          e.preventDefault();
          handleSelectOption(opt.id, opt.isCorrect);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSelectOption, isRevealed, question.options]);

  // Options the learner expanded in place; expanding never answers.
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const toggleExpanded = (id: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const selectedOption = question.options.find((o) => o.id === selectedOptionId);

  return (
    <>
      <FrontFields {...props} fit="answer" />

      {question.options.length >= 2 ? (
        <div
          data-testid="choice-options"
          // Short screens (<= 700 px tall, small phones): the 2x2 grid wide screens use, with
          // compact rows, so all four options fit above Show Answer (owner decision, QA sweep).
          className="grid w-full max-w-xl grid-cols-1 gap-2.5 sm:grid-cols-2 [@media(max-height:700px)]:grid-cols-2 [@media(max-height:700px)]:gap-1.5"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
        >
          {question.options.map((opt, idx) => {
            const isSelected = selectedOptionId === opt.id;
            let stateClasses =
              'border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]';
            if (isRevealed) {
              if (opt.isCorrect) {
                stateClasses =
                  'border-emerald-500 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200';
              } else if (isSelected && !opt.isCorrect) {
                stateClasses = 'border-rose-500 bg-rose-500/15 text-rose-800 dark:text-rose-200';
              } else {
                stateClasses =
                  'border-[var(--border)] bg-[var(--bg)] text-[var(--muted)] opacity-60';
              }
            }

            const plainText = stripRuby(stripRichText(opt.text), rubyDisplay);
            const isLong = plainText.length > LONG_OPTION_CHARS;
            const isExpanded = expandedIds.has(opt.id);

            return (
              <div key={opt.id} className="flex min-w-0 items-stretch gap-1">
                <button
                  type="button"
                  data-testid={`choice-option-${idx + 1}`}
                  data-correct={opt.isCorrect ? 'true' : 'false'}
                  // Long meanings clamp to two lines below; the full text stays in the tooltip
                  // (plain text the way the card shows it) and behind the "more" toggle for touch.
                  title={plainText}
                  disabled={isRevealed}
                  lang={opt.lang}
                  onClick={() => handleSelectOption(opt.id, opt.isCorrect)}
                  className={`flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-2xl border px-4 py-3 text-left text-sm font-medium transition-colors [@media(max-height:700px)]:gap-1.5 [@media(max-height:700px)]:rounded-xl [@media(max-height:700px)]:px-2 [@media(max-height:700px)]:py-1.5 [@media(max-height:700px)]:text-[13px] ${stateClasses}`}
                >
                  <span className="flex h-6 w-6 shrink-0 [@media(max-height:700px)]:h-5 [@media(max-height:700px)]:w-5 [@media(max-height:700px)]:text-[10px] items-center justify-center rounded-full border border-current/30 text-xs font-bold tabular-nums">
                    {idx + 1}
                  </span>
                  <span
                    data-testid={`choice-text-${idx + 1}`}
                    className={`min-w-0 flex-1 break-words ${isExpanded ? '' : 'line-clamp-2'}`}
                  >
                    <RichText
                      text={opt.text}
                      lang={opt.lang}
                      hideRuby={false}
                      pinyinToneColors={pinyinToneColors}
                    />
                  </span>
                  {isRevealed && (opt.isCorrect || isSelected) && (
                    // More than colour: a mark and words, so the verdict reads without the hue.
                    <>
                      <span aria-hidden="true" className="shrink-0 font-bold">
                        {opt.isCorrect ? '✓' : '✗'}
                      </span>
                      <span className="sr-only">
                        {opt.isCorrect ? '(correct answer)' : '(your answer, incorrect)'}
                      </span>
                    </>
                  )}
                </button>
                {isLong && (
                  <button
                    type="button"
                    data-testid={`choice-more-${idx + 1}`}
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Show less of' : 'Show full text of'} option ${idx + 1}`}
                    onClick={() => toggleExpanded(opt.id)}
                    className="min-h-11 min-w-11 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-1 text-xs font-semibold text-[var(--muted)] hover:text-[var(--fg)]"
                  >
                    {isExpanded ? 'Less' : 'More'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-[var(--muted)]">
          Add more notes to this deck for 4-option multiple choice (tap Show Answer to reveal).
        </p>
      )}

      {isRevealed && selectedOption && (
        <div
          data-testid="choice-feedback"
          className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
            selectedOption.isCorrect
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
          }`}
        >
          {selectedOption.isCorrect
            ? 'Correct ✓ · Suggested: Good'
            : 'Incorrect · Suggested: Again'}
        </div>
      )}

      <RevealedAnswer {...props} />
    </>
  );
}

export const choiceAnswerMode: AnswerModePlugin = {
  mode: 'choice',
  capturesFrontInteraction: true,
  render: (props) => <ChoiceModeView {...props} />,
};
