import type { RubyDisplay } from '@flash/core';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { RubyDisplayContext } from '../components/RichText.tsx';
import { SpeakerButton } from '../components/SpeakerButton.tsx';
import {
  canVerticalSwipeFromScroll,
  SWIPE_INTENT_LABEL,
  type SwipeIntent,
} from './studyGestures.ts';

interface StudyCardSwipe {
  dx: number;
  dy: number;
  active: boolean;
}

export interface StudyCardProps {
  answerMode: string;
  /** Changes when advancing to a new card showing; plays a light compositor-only enter transition. */
  cardKey?: string | undefined;
  /** The layout's ruby flag, applied to every field rendered inside the card. */
  rubyDisplay?: RubyDisplay | undefined;
  deckName: string;
  layoutLabel: string;
  isRevealed: boolean;
  /** True when the final reveal step ("third side" extras) is open on a multi-step card. */
  isExtrasOpen?: boolean;
  /** "Turn the card" after the first flip: each new value plays a short turn (not on a new card). */
  turnFace?: number | undefined;
  /** Front of an interactive mode (typed / choice / draw): taps do not flip the card. */
  capturesFront: boolean;
  /** Whether swiping the card is currently allowed (revealed, or non-interactive front). */
  canSwipe: boolean;
  /** Whether a right-swipe (Back / Undo) has a previous card to return to. */
  canUndo: boolean;
  /** Brief visual bounce when swiping right with nothing to undo. */
  bounceBack?: boolean;
  onBounceEnd?: () => void;
  /** Optional ref to the `.card-scroll` body for scroll-edge swipe coordination. */
  scrollRef?: RefObject<HTMLDivElement | null>;
  hint: string | null;
  swipe: StudyCardSwipe;
  swipeIntent: SwipeIntent;
  /** True once the drag has crossed the commit threshold (72 px X / 80 px Y). */
  swipeReady?: boolean;
  /** Normalized progress (0..1) toward the swipe commit threshold during an active drag. */
  swipeProgress?: number;
  showSpeaker: boolean;
  onSpeak: (rate?: number) => void;
  needsAiReview: boolean;
  onMarkReviewed: () => void;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: () => void;
  /** The answer-mode renderer output (§5.2). */
  children: ReactNode;
}

const INTENT_BORDER: Record<Exclude<SwipeIntent, null>, string> = {
  again: 'border-rose-500 ring-2 ring-rose-500/30',
  hard: 'border-amber-500 ring-2 ring-amber-500/30',
  good: 'border-emerald-500 ring-2 ring-emerald-500/30',
  easy: 'border-sky-500 ring-2 ring-sky-500/30',
  back: 'border-violet-500 ring-2 ring-violet-500/30',
};

const INTENT_BADGE_READY: Record<Exclude<SwipeIntent, null>, string> = {
  again: 'bg-rose-500 text-white shadow-sm',
  hard: 'bg-amber-500 text-white shadow-sm',
  good: 'bg-emerald-500 text-white shadow-sm',
  easy: 'bg-sky-500 text-white shadow-sm',
  back: 'bg-violet-500 text-white shadow-sm',
};

const INTENT_BAR_COLOR: Record<Exclude<SwipeIntent, null>, string> = {
  again: 'bg-rose-500',
  hard: 'bg-amber-500',
  good: 'bg-emerald-500',
  easy: 'bg-sky-500',
  back: 'bg-violet-500',
};

const BACK_DISABLED_BORDER = 'border-slate-400 ring-2 ring-slate-400/20';

function getSwipeVisuals(swipeIntent: SwipeIntent, swipeReady: boolean, canUndo: boolean) {
  const disabledBack = swipeIntent === 'back' && !canUndo;
  let borderClass = 'border-[var(--border)]';
  let progressBarColor = 'bg-[var(--accent)]';
  if (disabledBack) {
    borderClass = BACK_DISABLED_BORDER;
    progressBarColor = 'bg-slate-400';
  } else if (swipeIntent) {
    borderClass = INTENT_BORDER[swipeIntent];
    progressBarColor = INTENT_BAR_COLOR[swipeIntent];
  }
  const readyAndValid = swipeReady && swipeIntent !== null && !disabledBack;
  const badgeClass = readyAndValid
    ? `${INTENT_BADGE_READY[swipeIntent]} swipe-badge-detent`
    : 'bg-[var(--surface-2)] text-[var(--fg)]';
  return { borderClass, progressBarColor, readyAndValid, badgeClass };
}

function dragTransform(swipe: StudyCardSwipe): string {
  const tx = Math.max(-90, Math.min(90, swipe.dx * 0.45));
  const ty = Math.max(-60, Math.min(60, swipe.dy * 0.4));
  const rot = Math.max(-3, Math.min(3, swipe.dx * 0.025));
  return `translate3d(${tx}px, ${ty}px, 0) rotate(${rot}deg)`;
}

/**
 * The swipeable / tappable study card (Phase 13 adaptive layout).
 *
 * Sizing lives in CSS: the card is a flex item that takes whatever height the study screen
 * leaves (never the page), and its body is a size container (`.card-scroll`) so the
 * `card-fit-*` text classes scale with the card and long content scrolls inside it.
 *
 * Touch-action: when the card body fits without scrolling, `touch-action: none` lets all 4
 * swipe directions (including vertical Up/Down on Android WebView) run without browser
 * scroll cancellation. When the body overflows, `.card-scroll` switches to `pan-y` for
 * native vertical scrolling, while a non-passive edge check still lets outward edge swipes
 * and header swipes work reliably.
 */
export function StudyCard({
  answerMode,
  cardKey,
  rubyDisplay,
  deckName,
  layoutLabel,
  isRevealed,
  isExtrasOpen = false,
  turnFace,
  capturesFront,
  canSwipe,
  canUndo,
  bounceBack = false,
  onBounceEnd,
  scrollRef,
  hint,
  swipe,
  swipeIntent,
  swipeReady = false,
  swipeProgress = 0,
  showSpeaker,
  onSpeak,
  needsAiReview,
  onMarkReviewed,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  children,
}: Readonly<StudyCardProps>) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = scrollRef ?? internalScrollRef;
  const [bodyOverflows, setBodyOverflows] = useState(false);
  const mountedCardKeyRef = useRef<string | undefined>(cardKey);

  // Subtle compositor-only entrance when advancing to a new card (skipped on initial mount and reduced motion).
  useLayoutEffect(() => {
    if (cardKey === undefined || cardKey === mountedCardKeyRef.current) return;
    mountedCardKeyRef.current = cardKey;
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    cardRef.current?.animate?.(
      [
        { opacity: 0.45, transform: 'translate3d(0, 8px, 0) scale(0.988)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 160, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [cardKey]);

  // A light turn as the new side appears. The side is already painted (the swap never waits on
  // it, §8), and reduced motion skips it.
  useLayoutEffect(() => {
    if (
      turnFace === undefined ||
      globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return;
    innerRef.current?.animate?.(
      [
        { opacity: 0.3, transform: 'scaleX(0.94)' },
        { opacity: 1, transform: 'none' },
      ],
      160,
    );
  }, [turnFace]);

  // Measure whether `.card-scroll` currently overflows vertically.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      setBodyOverflows(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (innerRef.current) ro.observe(innerRef.current);
    return () => ro.disconnect();
  }, [bodyRef, isRevealed, isExtrasOpen, children]);

  // When the body overflows, prevent browser overscroll/pointercancel ONLY on outward vertical
  // drags at the scroll edge so vertical swipes still work while mid-body scrolling stays native.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || !bodyOverflows || !canSwipe) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length !== 1) {
        tracking = false;
        return;
      }
      startX = t.clientX;
      startY = t.clientY;
      tracking = true;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!tracking) return;
      const t = e.touches[0];
      if (!t) return;
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 4) {
        if (canVerticalSwipeFromScroll(dy, el.scrollTop, el.scrollHeight, el.clientHeight)) {
          e.preventDefault();
        } else {
          // User is actively scrolling inside the body; stop intercepting this touch.
          tracking = false;
        }
      }
    };
    const onTouchEnd = () => {
      tracking = false;
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [bodyOverflows, bodyRef, canSwipe]);

  const isDragging = swipe.active && canSwipe;
  const { borderClass, progressBarColor, readyAndValid, badgeClass } = getSwipeVisuals(
    swipeIntent,
    swipeReady,
    canUndo,
  );

  return (
    <div
      ref={cardRef}
      data-testid="study-card"
      data-answer-mode={answerMode}
      data-dragging={isDragging ? 'true' : 'false'}
      data-swipe-intent={swipeIntent ?? undefined}
      data-swipe-ready={readyAndValid ? 'true' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onAnimationEnd={bounceBack ? onBounceEnd : undefined}
      style={{
        touchAction: 'none',
        transform: isDragging ? dragTransform(swipe) : undefined,
      }}
      className={`study-card relative flex min-h-[7rem] min-w-0 flex-1 select-none flex-col overflow-hidden rounded-3xl border bg-[var(--surface)] shadow-sm sm:min-h-[9rem] ${
        !isRevealed && capturesFront ? '' : 'cursor-pointer'
      } ${bounceBack ? 'study-card-bounce-right' : ''} ${borderClass}`}
    >
      {/* Compositor-only swipe threshold progress bar (zero layout impact) */}
      {isDragging && swipeProgress > 0.12 && (
        <div
          aria-hidden="true"
          data-testid="swipe-progress-bar"
          className={`pointer-events-none absolute inset-x-0 top-0 h-1 origin-center ${progressBarColor}`}
          style={{
            transform: `scaleX(${Math.min(1, swipeProgress)})`,
            opacity: readyAndValid ? 1 : 0.45 + swipeProgress * 0.4,
          }}
        />
      )}
      {/* Deck & layout pill + card controls (SpeakerButton, AI provenance badge, §7.2, §10.3) */}
      <div className="flex shrink-0 items-start justify-between gap-2 px-4 pt-3 text-xs text-[var(--muted)] sm:px-5 sm:pt-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate font-medium">{deckName}</span>
          <span aria-hidden="true">·</span>
          <span className="rounded-md bg-[var(--surface-2)] px-1.5 py-0.5">{layoutLabel}</span>
        </div>
        {swipeIntent ? (
          <div
            data-testid="swipe-intent-badge"
            className={`pointer-events-none rounded-full px-3 py-1 text-xs font-bold tracking-wide transition-colors duration-150 ${badgeClass}`}
          >
            {SWIPE_INTENT_LABEL[swipeIntent]}
          </div>
        ) : (
          <div
            className="flex flex-wrap items-center justify-end gap-1.5"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            {showSpeaker && <SpeakerButton onPlay={onSpeak} testIdPrefix="study-audio" size="sm" />}
            {needsAiReview && (
              <>
                <span
                  data-testid="needs-review-badge"
                  className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                >
                  Check AI card
                </span>
                <button
                  type="button"
                  data-testid="mark-reviewed-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMarkReviewed();
                  }}
                  className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                >
                  Mark checked
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Size container: text scales with it, overflow scrolls here instead of the page. */}
      <div
        ref={bodyRef}
        data-testid="study-card-body"
        data-revealed={isRevealed ? 'true' : 'false'}
        data-extras-open={isExtrasOpen ? 'true' : 'false'}
        data-overflowing={bodyOverflows ? 'true' : 'false'}
        style={{ touchAction: bodyOverflows ? 'pan-y' : 'none' }}
        className="card-scroll min-h-0 flex-1"
      >
        <div
          ref={innerRef}
          className="card-scroll-inner flex min-h-full flex-col items-center gap-4 px-4 pb-5 pt-2 text-center sm:gap-6 sm:px-8 sm:pb-8"
        >
          <RubyDisplayContext.Provider value={rubyDisplay ?? 'both'}>
            {children}
          </RubyDisplayContext.Provider>
          {hint && (
            <p data-testid="card-reveal-hint" className="text-xs text-[var(--muted)]">
              {hint}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
