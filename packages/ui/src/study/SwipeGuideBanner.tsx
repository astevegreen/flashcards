import type { RatingButtonMode } from '@flash/core';
import { useLayoutEffect, useRef } from 'react';
import {
  SWIPE_INTENT_LABEL,
  swipeIntentFor,
  type SwipeDirection,
  type SwipeMapping,
} from './studyGestures.ts';

export interface SwipeGuideBannerProps {
  ratingMode: RatingButtonMode;
  /** The swipe actions chosen in Settings; a direction set to Nothing is left out. */
  mapping: SwipeMapping;
  onDismiss: () => void;
}

const HINT_ORDER: readonly (readonly [SwipeDirection, string])[] = [
  ['left', '←'],
  ['down', '↓'],
  ['up', '↑'],
  ['right', '→'],
];

/** The hint's entries, e.g. `['← Good', '↓ Again']`, in left, down, up, right order. */
export function swipeGuideItems(mapping: SwipeMapping, ratingMode: RatingButtonMode): string[] {
  return HINT_ORDER.flatMap(([direction, arrow]) => {
    const intent = swipeIntentFor(mapping[direction], ratingMode);
    return intent ? [`${arrow} ${SWIPE_INTENT_LABEL[intent]}`] : [];
  });
}

/** The line shown in place of hidden rating buttons, e.g. `Swipe ← Good · ↓ Again`. */
export function ratingSwipeHint(mapping: SwipeMapping, ratingMode: RatingButtonMode): string {
  return `Swipe ${swipeGuideItems(mapping, ratingMode).join(' · ')}`;
}

export interface RatingSwipeHintProps {
  ratingMode: RatingButtonMode;
  mapping: SwipeMapping;
  onShowRatings: () => void;
}

/**
 * Settings › Hide rating buttons: the swipe hint that replaces them after the reveal. Swipes and
 * the number keys rate; "Show ratings" brings the buttons back for this card (typed / choice /
 * draw answers, mouse and screen-reader users). Lazily loaded with this module, so the study
 * screen's initial bundle carries only the slot (§8).
 */
export function RatingSwipeHint({
  ratingMode,
  mapping,
  onShowRatings,
}: Readonly<RatingSwipeHintProps>) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // A keyboard reveal that beat this chunk parked focus on the rating bar: take it over.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    // The bar is the nearest `tabIndex={-1}` ancestor, however deeply the hint is wrapped.
    const bar = button?.closest('[tabindex="-1"]');
    if (bar && document.activeElement === bar) button?.focus();
  }, []);
  return (
    <p
      data-testid="rating-swipe-hint"
      className="flex flex-wrap items-center justify-center gap-x-3 py-2 text-xs text-[var(--muted)]"
    >
      <span>{ratingSwipeHint(mapping, ratingMode)}</span>
      <button
        ref={buttonRef}
        type="button"
        data-testid="show-ratings"
        data-focus-default=""
        onClick={onShowRatings}
        className="font-medium text-[var(--fg)] underline"
      >
        Show ratings
      </button>
    </p>
  );
}

/**
 * One-time, dismissible touch swipe tutorial hint on the Study screen.
 * Lazily loaded so desktop and returning users pay zero initial bundle cost (§8).
 */
export function SwipeGuideBanner({
  ratingMode,
  mapping,
  onDismiss,
}: Readonly<SwipeGuideBannerProps>) {
  const items = swipeGuideItems(mapping, ratingMode);
  return (
    <aside
      aria-label="Swipe gestures guide"
      data-testid="swipe-guide"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--fg)] short:hidden"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        {items.length > 0 && (
          <span className="font-semibold text-[var(--accent)]">Swipe card:</span>
        )}
        {items.map((item) => (
          <span key={item}>{item}</span>
        ))}
        <span className="text-[var(--muted)]">{items.length > 0 ? '· ' : ''}Tap to flip</span>
      </div>
      <button
        type="button"
        data-testid="swipe-guide-dismiss"
        onClick={onDismiss}
        className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1 font-semibold text-[var(--fg)] hover:bg-[var(--surface-2)]"
      >
        Got it
      </button>
    </aside>
  );
}
