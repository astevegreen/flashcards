import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { useApp } from '../state/AppContext.tsx';

const LazyDeckMap = lazyWithRetry(() => import('./DeckMapScreen.tsx'), { closeWith: 'onBack' });

export interface DeckMapLinks {
  onStudyDeck: (deckId: string) => void;
  onViewCards: ((deckId: string) => void) | undefined;
}

/**
 * Lets a screen open a deck's map in its own place: render `mapScreen` instead of the screen when
 * it is set. Closing it gives focus back to the control that opened it, by element id.
 */
export function useDeckMap({ onStudyDeck, onViewCards }: DeckMapLinks): {
  openMap: (deckId: string, triggerId: string) => void;
  mapScreen: ReactNode;
} {
  const { state } = useApp();
  const [open, setOpen] = useState<{ deckId: string; triggerId: string }>();
  const returnFocusTo = useRef<string>(undefined);

  useEffect(() => {
    if (open || returnFocusTo.current === undefined) return;
    document.getElementById(returnFocusTo.current)?.focus();
    returnFocusTo.current = undefined;
  }, [open]);

  const deck = open && state.decks.get(open.deckId);
  const available = deck !== undefined && !deck.archived;
  // Forget the map of a deck that a sync took away, or restoring the deck would reopen it.
  if (open && !available) setOpen(undefined);
  const mapScreen =
    open && available ? (
      <Suspense
        fallback={<div className="py-12 text-center text-sm text-[var(--muted)]">Loading map…</div>}
      >
        <LazyDeckMap
          deckId={open.deckId}
          onStudyDeck={onStudyDeck}
          onViewCards={onViewCards}
          onBack={() => {
            returnFocusTo.current = open.triggerId;
            setOpen(undefined);
          }}
        />
      </Suspense>
    ) : null;

  return { openMap: (deckId, triggerId) => setOpen({ deckId, triggerId }), mapScreen };
}
