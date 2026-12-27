import type { RatingButtonMode, ReviewRating } from '@flash/core';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

export interface RatingBarProps {
  /** The answer was shown for this card (rating is open), even if flipped back to the front. */
  isRevealed: boolean;
  /** Show the "Show Answer" button before the reveal (a per-device setting; off on phones). */
  showRevealButton?: boolean;
  isFullyRevealed: boolean;
  revealStep: number;
  totalRevealSteps: number;
  /** "Turn the card": each step is a side of its own, counted from the front (side 1). */
  turn?: boolean;
  ratingMode: RatingButtonMode;
  suggestedRating: ReviewRating | undefined;
  /** Next time per answer; `null` = no times on the buttons (practice). */
  intervals: Readonly<Record<ReviewRating, { label: string }>> | null;
  /** A practice round: a line above the buttons says its answers leave the schedule alone. */
  practice?: boolean;
  /** Settings › Hide rating buttons: shown after the reveal in place of the buttons. */
  ratingsHint?: ReactNode;
  /**
   * Set while this device has not used "Reveal more" yet: a one-line hint shows under the button,
   * and this dismisses it for good.
   */
  onDismissRevealMoreHint?: (() => void) | undefined;
  onRevealNext: () => void;
  onRate: (rating: ReviewRating) => void;
}

interface RatingButtonSpec {
  rating: ReviewRating;
  testId: string;
  label: string;
  /** Number-key shortcut shown on the button (§5.1). */
  shortcut: string;
  tone: string;
  normal: string;
  suggested: string;
}

// Full class strings (not composed) so Tailwind's scanner keeps every utility.
const RATING_BUTTONS: readonly RatingButtonSpec[] = [
  {
    rating: 1,
    testId: 'rate-again',
    label: 'Again',
    shortcut: '1',
    tone: 'text-rose-800 hover:bg-rose-500/20 dark:text-rose-300',
    normal: 'border-rose-500/30 bg-rose-500/10',
    suggested: 'border-rose-500 bg-rose-500/20 ring-2 ring-rose-500/50',
  },
  {
    rating: 2,
    testId: 'rate-hard',
    label: 'Hard',
    shortcut: '4',
    tone: 'text-amber-800 hover:bg-amber-500/20 dark:text-amber-400',
    normal: 'border-amber-500/30 bg-amber-500/10',
    suggested: 'border-amber-500/30 bg-amber-500/10',
  },
  {
    rating: 3,
    testId: 'rate-good',
    label: 'Good',
    shortcut: '2',
    tone: 'text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-400',
    normal: 'border-emerald-500/30 bg-emerald-500/10',
    suggested: 'border-emerald-500 bg-emerald-500/20 ring-2 ring-emerald-500/50',
  },
  {
    rating: 4,
    testId: 'rate-easy',
    label: 'Easy',
    shortcut: '3',
    tone: 'text-sky-800 hover:bg-sky-500/20 dark:text-sky-400',
    normal: 'border-sky-500/30 bg-sky-500/10',
    suggested: 'border-sky-500 bg-sky-500/20 ring-2 ring-sky-500/50',
  },
];

function isSuggested(
  rating: ReviewRating,
  suggested: ReviewRating | undefined,
  mode: RatingButtonMode,
): boolean {
  if (rating === 2) return false;
  if (rating === 3) return suggested === 3 || (suggested === 4 && mode === '2');
  return suggested === rating;
}

const REVEAL_BUTTON_CLASS =
  'min-h-[3.75rem] w-full rounded-2xl bg-[var(--accent)] py-3 text-base font-semibold text-[var(--on-accent)] shadow-sm transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.98] short:py-5';

const ARROW_STEP: Record<string, number> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};

/**
 * Landscape phones put the bar beside the card. Before the reveal with Show Answer turned off
 * (phones by default) it holds only the visually hidden reveal button, so it takes no width (its
 * negative margin cancels the study row's `gap-3`; it clips that button, whose 44 px touch minimum
 * would otherwise reach past the screen) and the card spans the screen's width.
 */
function barClass(isRevealed: boolean, showRevealButton: boolean): string {
  const base = 'relative outline-none flex shrink-0 flex-col gap-2 short:justify-end';
  return isRevealed || showRevealButton
    ? `${base} short:w-44`
    : `${base} short:-ml-3 short:overflow-hidden`;
}

/** The first-use line under "Reveal more", until this device uses it or dismisses the line. */
function RevealMoreHint({
  shown,
  onDismiss,
}: Readonly<{ shown: boolean; onDismiss: (() => void) | undefined }>) {
  if (!shown || !onDismiss) return null;
  return (
    <p
      data-testid="reveal-more-hint"
      // Not in short landscape: the column beside the card has no room for it there.
      className="flex items-center justify-center gap-1 text-xs text-[var(--muted)] short:hidden"
    >
      <span className="min-w-0">Shows the next part of the card</span>
      <button
        type="button"
        data-testid="reveal-more-hint-dismiss"
        aria-label="Dismiss hint"
        onClick={onDismiss}
        className="shrink-0 rounded-md px-1.5 text-sm leading-none hover:text-[var(--fg)]"
      >
        ×
      </button>
    </p>
  );
}

/**
 * Show Answer / Reveal more / rating buttons (Phase 13).
 *
 * Keyboard & D-pad: buttons are in DOM (= tab) order; while a rating button has focus the
 * arrow keys move focus between them instead of rating (Enter / Space rates the focused one,
 * `1–4` still rate from anywhere). When a keyboard user's focused control disappears on
 * flip or rate, focus moves to the next sensible control instead of falling to `<body>`.
 */
export function RatingBar({
  isRevealed,
  showRevealButton = true,
  isFullyRevealed,
  revealStep,
  totalRevealSteps,
  turn = false,
  ratingMode,
  suggestedRating,
  intervals,
  practice = false,
  ratingsHint,
  onDismissRevealMoreHint,
  onRevealNext,
  onRate,
}: Readonly<RatingBarProps>) {
  const side = turn ? 1 : 0;
  const hasHint = Boolean(ratingsHint);
  const barRef = useRef<HTMLDivElement | null>(null);
  // When a keyboard action inside the bar (Enter / Space on a button, or a 1–4 key while a
  // button has focus) flips or rates, the focused button unmounts. Remember when that happened.
  const keyboardActionAtRef = useRef(-Infinity);
  const wasRevealedRef = useRef(isRevealed);
  // What had focus at the latest click or key press on the page, to tell whether answering took
  // its control away (a key pressed with nothing focused leaves body here, so nothing moves).
  const lastFocusedRef = useRef<Element | null>(null);

  // Native listeners: the bar itself is a layout wrapper, not an interactive element.
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const mark = () => (keyboardActionAtRef.current = performance.now());
    // detail === 0: the click came from Enter / Space, not a pointer.
    const onClick = (e: MouseEvent) => e.detail === 0 && mark();
    const onKey = (e: KeyboardEvent) => /^[1-4]$/.test(e.key) && mark();
    bar.addEventListener('click', onClick, true);
    bar.addEventListener('keydown', onKey);
    const note = () => (lastFocusedRef.current = document.activeElement);
    document.addEventListener('click', note, true);
    document.addEventListener('keydown', note, true);
    return () => {
      document.removeEventListener('click', note, true);
      document.removeEventListener('keydown', note, true);
      bar.removeEventListener('click', onClick, true);
      bar.removeEventListener('keydown', onKey);
    };
  }, []);

  useLayoutEffect(() => {
    // Answering on the card (a Choice option, the typed Check button) also reveals, and the
    // control that had focus is then disabled or gone, so focus would be lost with no key press.
    const last = lastFocusedRef.current;
    const justAnswered =
      isRevealed &&
      !wasRevealedRef.current &&
      last !== null &&
      !barRef.current?.contains(last) &&
      (!last.isConnected || (last instanceof HTMLButtonElement && last.disabled));
    wasRevealedRef.current = isRevealed;
    if (!justAnswered && performance.now() - keyboardActionAtRef.current > 1000) return;
    keyboardActionAtRef.current = -Infinity;
    const active = document.activeElement;
    // Focus was lost only if it sits on <body>, on the button React just removed, or on a
    // control the answer disabled.
    if (
      active &&
      active !== document.body &&
      active.isConnected &&
      !(active instanceof HTMLButtonElement && active.disabled)
    ) {
      return;
    }
    // The default control, else the bar itself (no default at revealStep 0, or while the
    // hidden-ratings hint is still loading: the hint takes focus from the bar when it mounts).
    const bar = barRef.current;
    (bar?.querySelector<HTMLElement>('[data-focus-default]') ?? bar)?.focus();
  }, [isRevealed, isFullyRevealed, revealStep, hasHint]);

  const visible = RATING_BUTTONS.filter(
    (b) => (b.rating !== 2 || ratingMode === '4') && (b.rating !== 4 || ratingMode !== '2'),
  );
  const defaultRating: ReviewRating =
    suggestedRating !== undefined && visible.some((b) => b.rating === suggestedRating)
      ? suggestedRating
      : 3;

  return (
    <div ref={barRef} tabIndex={-1} className={barClass(isRevealed, showRevealButton)}>
      {!isRevealed ? (
        // With the button turned off (phones by default) it stays for screen readers and keyboard
        // users, visually hidden: the card surface itself is not an accessible control (§10).
        <button
          key="reveal"
          type="button"
          data-testid={showRevealButton ? 'reveal-button' : 'reveal-button-hidden'}
          data-focus-default=""
          onClick={onRevealNext}
          className={showRevealButton ? REVEAL_BUTTON_CLASS : 'sr-only'}
        >
          Show Answer <span className="ml-1 text-xs opacity-80 pointer-coarse:hidden">(Space)</span>
        </button>
      ) : (
        <>
          {/* Not on the front after flipping back: "Reveal more (0/n)" would read wrong. */}
          {revealStep > 0 && !isFullyRevealed && (
            <button
              key="reveal-more"
              type="button"
              data-testid="reveal-more-button"
              data-focus-default=""
              onClick={onRevealNext}
              onKeyDown={(e) => {
                // Arrow keys on "Reveal more" move focus into the rating buttons, never rate
                // (the global ← / ↓ / ↑ / → shortcuts only apply when no button has focus).
                const step = ARROW_STEP[e.key];
                if (step === undefined) return;
                e.preventDefault();
                e.stopPropagation();
                // With the ratings hidden, "Show ratings" stands in for the rating buttons.
                if (step > 0) {
                  barRef.current
                    ?.querySelector<HTMLElement>(
                      '[role="toolbar"] button,[data-testid="show-ratings"]',
                    )
                    ?.focus();
                }
              }}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] py-2 text-xs font-medium text-[var(--muted)] hover:bg-[var(--surface-2)]"
            >
              {turn ? 'Next side' : 'Reveal more'} ({revealStep + side}/{totalRevealSteps + side})
              <span className="pointer-coarse:hidden"> · Space</span>
            </button>
          )}
          <RevealMoreHint
            shown={revealStep > 0 && !isFullyRevealed}
            onDismiss={onDismissRevealMoreHint}
          />

          {practice && (
            <p
              data-testid="practice-note"
              className="text-center text-xs text-[var(--muted)] short:text-[11px]"
            >
              Practice answers don&apos;t change your schedule
            </p>
          )}
          {ratingsHint}
          {/* Not rendered (rather than hidden) with the hint, so focus can never land in it. */}
          {!hasHint && (
            <div
              role="toolbar"
              aria-label="Rate this card"
              data-testid="rating-bar"
              onKeyDown={(e) => {
                const buttons = [...e.currentTarget.querySelectorAll('button')];
                const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
                if (idx < 0) return;
                const step = ARROW_STEP[e.key];
                const next =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? buttons.length - 1
                      : step !== undefined
                        ? (idx + step + buttons.length) % buttons.length
                        : -1;
                if (next < 0) return;
                // Keep the arrow from also reaching the global ← / → rating shortcuts.
                e.preventDefault();
                e.stopPropagation();
                buttons[next]?.focus();
              }}
              className={`grid gap-2 short:grid-cols-1 ${
                ratingMode === '2'
                  ? 'grid-cols-2'
                  : ratingMode === '4'
                    ? 'grid-cols-4'
                    : 'grid-cols-3'
              }`}
            >
              {visible.map((b) => {
                const suggested = isSuggested(b.rating, suggestedRating, ratingMode);
                return (
                  <button
                    key={b.rating}
                    type="button"
                    data-testid={b.testId}
                    data-suggested={suggested ? 'true' : undefined}
                    data-focus-default={
                      isFullyRevealed && b.rating === defaultRating ? '' : undefined
                    }
                    onClick={() => onRate(b.rating)}
                    className={`flex min-h-[3.75rem] min-w-0 flex-col items-center justify-center rounded-2xl border py-2.5 transition-[transform,background-color,border-color] duration-150 active:scale-[0.97] short:min-h-0 short:py-2 ${b.tone} ${
                      suggested ? b.suggested : b.normal
                    }`}
                  >
                    <span className="text-sm font-bold">
                      {b.label}
                      {suggested ? ' ★' : ''}
                    </span>
                    <span className="text-xs">
                      {intervals?.[b.rating].label}
                      <span className="pointer-coarse:hidden">
                        {intervals ? ` · ${b.shortcut}` : b.shortcut}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
