import type { RatingButtonMode } from '@flash/core';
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
