import { noteField } from '@flash/core';
import {
  extractDrawableCharacters,
  resolveDrawingMode,
  resolveStrokeScriptForLang,
} from '@flash/core/drawing';
import type { HandwritingCandidate } from '@flash/platform';
import { Suspense, useState } from 'react';
import { lazyWithRetry } from '../../lazy/lazyWithRetry.tsx';
import { languageName } from '../../library/languageName.ts';
import { DrawLookupPanel } from '../../drawing/DrawLookupPanel.tsx';
import { RevealedAnswer } from './AnswerShell.tsx';
import { FrontFields } from './FrontFields.tsx';
import type { AnswerModePlugin, AnswerModeRenderProps } from './types.ts';

const LazyDrawQuizPanel = lazyWithRetry(() => import('../../drawing/DrawQuizPanel.tsx'));

/** The field drawn from: the layout's answer field, else the first non-media field shown first. */
function drawAnswerFieldKey({
  layout,
  noteType,
}: Pick<AnswerModeRenderProps, 'layout' | 'noteType'>): string {
  const step0 = layout.reveal_steps[0] ?? [];
  const nonMediaStep0 = step0.filter((k) => {
    const f = noteType?.fields.find((nf) => nf.key === k);
    return f?.kind !== 'image' && f?.kind !== 'audio';
  });
  return (
    layout.answer_field ??
    nonMediaStep0.find((k) => k === 'word' || k === 'character' || k === 'hanja') ??
    nonMediaStep0[0] ??
    step0[0] ??
    'word'
  );
}

function DrawModeView(props: Readonly<AnswerModeRenderProps>) {
  const { state, card, note, deck, layout, fieldMetaByKey, isRevealed, onEvaluateAndReveal } =
    props;
  const answerFieldKey = drawAnswerFieldKey(props);

  const expectedRaw = noteField(note, answerFieldKey) ?? '';
  const answerMeta = fieldMetaByKey.get(answerFieldKey);
  const answerLang = answerMeta?.lang ?? deck.language;
  const drawingMode = resolveDrawingMode(state.preferences, answerLang);
  const strokeScript = resolveStrokeScriptForLang(answerLang);
  const drawableChars = extractDrawableCharacters(expectedRaw, answerLang, {
    rubyDisplay: layout.ruby_display,
  });

  const [lookupCandidates, setLookupCandidates] = useState<readonly HandwritingCandidate[]>([]);
  const [selectedLookupChar, setSelectedLookupChar] = useState<string | null>(null);

  // A new card drops the old lookup in the same render it arrives.
  const [lookupCardId, setLookupCardId] = useState(card.id);
  if (lookupCardId !== card.id) {
    setLookupCardId(card.id);
    setLookupCandidates([]);
    setSelectedLookupChar(null);
  }

  const handleLookupReveal = () => {
    const expectedFirst = drawableChars[0];
    const matched =
      Boolean(expectedFirst) &&
      (selectedLookupChar === expectedFirst ||
        lookupCandidates.slice(0, 3).some((c) => c.character === expectedFirst));
    onEvaluateAndReveal({
      correct: matched,
      suggestedRating: matched ? 3 : 1,
      ...(selectedLookupChar ? { typedAnswer: selectedLookupChar } : {}),
    });
  };

  return (
    <>
      <FrontFields
        {...props}
        fit="answer"
        className="flex w-full max-w-2xl flex-col items-center gap-2 pt-4"
      />

      {/* Drawing Surface by per-language mode (§6.4): graded | lookup | off */}
      {drawingMode === 'off' ? (
        <p data-testid="draw-mode-off-notice" className="text-xs text-[var(--muted)]">
          Drawing is turned off for <strong>{languageName(answerLang)}</strong> (change in Settings
          › Study). Tap Show Answer to study as Flip.
        </p>
      ) : drawableChars.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">
          No drawable CJK characters found in field “{answerMeta?.label ?? answerFieldKey}”. Tap
          Show Answer to reveal.
        </p>
      ) : drawingMode === 'graded' ? (
        <Suspense
          fallback={
            <div className="py-8 text-xs text-[var(--muted)]">Loading stroke practice…</div>
          }
        >
          <LazyDrawQuizPanel
            cardId={card.id}
            characters={drawableChars}
            script={strokeScript}
            isRevealed={isRevealed}
            onEvaluateAndReveal={onEvaluateAndReveal}
          />
        </Suspense>
      ) : (
        <DrawLookupPanel
          key={card.id}
          lang={answerLang}
          size={220}
          disabled={isRevealed}
          onCandidatesChange={setLookupCandidates}
          onSelectCandidate={(ch) => setSelectedLookupChar(ch)}
          {...(!isRevealed
            ? {
                onReveal: handleLookupReveal,
                revealLabel: selectedLookupChar
                  ? `Reveal (picked ${selectedLookupChar})`
                  : 'Reveal Answer',
              }
            : {})}
          testIdPrefix="study-draw-lookup"
        />
      )}

      <RevealedAnswer {...props} />
    </>
  );
}

export const drawAnswerMode: AnswerModePlugin = {
  mode: 'draw',
  capturesFrontInteraction: true,
  render: (props) => <DrawModeView {...props} />,
};
