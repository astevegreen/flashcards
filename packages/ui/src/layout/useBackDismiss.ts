import { useEffect, useRef } from 'react';

/** Marks a panel that Android Back closes (`domBackButtonDeps` finds it by this attribute). */
export const BACK_DISMISS_ATTR = 'data-back-dismiss';

/**
 * Closes a panel when Android Back sends it Escape (layout/backButton.ts dispatches that on the
 * marked element itself). An Escape bubbling up from a field inside is left alone, so typed text
 * survives. Put the returned ref and `{ [BACK_DISMISS_ATTR]: '' }` on the panel's root element.
 */
export function useBackDismiss<T extends HTMLElement>(onClose: (() => void) | undefined) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && e.target === el && !e.defaultPrevented) onClose();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [onClose]);
  return ref;
}

export const BACK_DISMISS_PROPS = { [BACK_DISMISS_ATTR]: '' };
