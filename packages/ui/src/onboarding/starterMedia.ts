import type { StarterMedia } from '@flash/core/starters';
import type { Storage } from '@flash/platform';
import { putMediaListTracked } from '../state/recentMedia.ts';

/** The bytes of a starter photo (embedded base64 in the lazily loaded deck module). */
export function starterMediaBytes(media: StarterMedia): Uint8Array {
  // `atob` yields one character per byte (0–255), so each code point is that byte.
  return Uint8Array.from(atob(media.base64), (c) => c.codePointAt(0) ?? 0);
}

/**
 * Stores starter photos in the media store, before the caller emits the `MediaAdded` events and
 * notes that use them (a seed, or the starter-deck upgrade).
 */
export function storeStarterMedia(storage: Storage, media: readonly StarterMedia[]): Promise<void> {
  return putMediaListTracked(
    storage,
    media.map((m) => ({ hash: m.hash, mime: m.mime, bytes: starterMediaBytes(m) })),
  );
}
