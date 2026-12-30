import { noteField } from '@flash/core';
import { Suspense, useContext, type ReactNode } from 'react';
import { RubyDisplayContext } from '../../components/RichText.tsx';
import { lazyWithRetry } from '../../lazy/lazyWithRetry.tsx';
import { cardTextFitClass } from '../fitText.ts';
import { tagText } from '../../components/tagText.ts';
import { readKoreanSounds } from '../koreanSounds.ts';
import { faceSteps } from '../revealSteps.ts';
import { CardFieldValue } from './CardFieldValue.tsx';
import type { AnswerModeRenderProps } from './types.ts';

/** The table of sounds loads only with a card from the Korean starter deck. */
const LazyStarterSound = lazyWithRetry(
  () => import('../StarterSound.tsx').then((m) => ({ default: m.StarterSound })),
  { quiet: true },
);

export interface RevealedAnswerProps extends Pick<
  AnswerModeRenderProps,
  | 'note'
  | 'deck'
  | 'fieldMetaByKey'
  | 'pinyinToneColors'
  | 'populatedRevealSteps'
  | 'revealStep'
  | 'isRevealed'
  | 'isFullyRevealed'
  | 'turned'
> {
  /** Shown above the back steps (Listen repeats its hidden front there). */
  children?: ReactNode;
}

/** The revealed back steps under every answer mode; nothing until the card is revealed (R7). */
export function RevealedAnswer({
  note,
  deck,
  fieldMetaByKey,
  pinyinToneColors,
  populatedRevealSteps,
  revealStep,
  isRevealed,
  isFullyRevealed,
  turned = false,
  children,
}: Readonly<RevealedAnswerProps>) {
  const rubyDisplay = useContext(RubyDisplayContext);
  if (!isRevealed) return null;
  const { tags } = note;
  const fallbackLang = deck.language;
  const visibleSteps = faceSteps(populatedRevealSteps, revealStep, turned);
  const hasExtrasPanel = populatedRevealSteps.length > 1 && isFullyRevealed;
  const mainSteps = hasExtrasPanel ? visibleSteps.slice(0, -1) : visibleSteps;
  const extrasStep = hasExtrasPanel ? visibleSteps.at(-1) : undefined;
  // A turned side stands alone (no front above it), so it drops the divider.
  const spacing = hasExtrasPanel ? 'gap-3 pt-4' : 'gap-4 pt-6';
  // The sound belongs to the first back step, so a later turned side goes without it.
  const showsSound =
    note.source_key.startsWith('nikl:') && !(turned && revealStep > 1) && readKoreanSounds();

  return (
    <div
      data-testid="card-back"
      className={`flex w-full max-w-2xl flex-col items-center ${
        turned ? 'gap-4 pt-4' : `border-t border-[var(--border)] ${spacing}`
      }`}
    >
      {!turned && children}

      {showsSound && (
        <Suspense fallback={null}>
          <LazyStarterSound note={note} />
        </Suspense>
      )}

      {mainSteps.map((stepKeys, stepIdx) => (
        <div key={stepIdx} className="flex w-full flex-col items-center gap-2">
          {stepKeys.map((fieldKey) => {
            const value = noteField(note, fieldKey);
            if (!value) return null;
            const meta = fieldMetaByKey.get(fieldKey);
            const isPrimaryBack =
              stepIdx === 0 &&
              (fieldKey === 'meaning' ||
                fieldKey === 'word' ||
                fieldKey === 'translation' ||
                fieldKey === 'explanation');
            return (
              <div
                key={fieldKey}
                data-testid={`back-field-${fieldKey}`}
                className={
                  isPrimaryBack
                    ? `whitespace-pre-wrap font-medium ${cardTextFitClass(value, 'answer', rubyDisplay)}`
                    : fieldKey === 'reading' || fieldKey === 'hanja' || fieldKey === 'eumhun'
                      ? `whitespace-pre-wrap text-[var(--accent)] ${cardTextFitClass(value, 'answer', rubyDisplay)}`
                      : `whitespace-pre-wrap text-[var(--muted)] ${cardTextFitClass(value, 'detail', rubyDisplay)}`
                }
              >
                <CardFieldValue
                  fieldKey={fieldKey}
                  value={value}
                  meta={meta}
                  fallbackLang={fallbackLang}
                  hideRuby={false}
                  pinyinToneColors={pinyinToneColors}
                />
              </div>
            );
          })}
        </div>
      ))}

      {extrasStep && (
        <div
          data-testid="card-extras-panel"
          className="card-extras-panel flex w-full flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]/70 px-4 py-3.5 text-left sm:px-5 sm:py-4"
        >
          {extrasStep.map((fieldKey) => {
            const value = noteField(note, fieldKey);
            if (!value) return null;
            const meta = fieldMetaByKey.get(fieldKey);
            return (
              <div
                key={fieldKey}
                data-testid={`back-field-${fieldKey}`}
                className="flex flex-col gap-1"
              >
                {meta?.label && (
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                    {meta.label}
                  </span>
                )}
                <div
                  className={`ruby-line whitespace-pre-wrap text-[var(--fg)] ${cardTextFitClass(value, 'detail', rubyDisplay)}`}
                >
                  <CardFieldValue
                    fieldKey={fieldKey}
                    value={value}
                    meta={meta}
                    fallbackLang={fallbackLang}
                    hideRuby={false}
                    pinyinToneColors={pinyinToneColors}
                  />
                </div>
              </div>
            );
          })}
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-xs text-[var(--muted)]"
                >
                  #{tagText(tag)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {!extrasStep && tags.length > 0 && isFullyRevealed && (
        <div className="flex flex-wrap justify-center gap-1.5 pt-2">
          {tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full bg-[var(--surface-2)] px-2.5 py-0.5 text-xs text-[var(--muted)]"
            >
              #{tagText(tag)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
