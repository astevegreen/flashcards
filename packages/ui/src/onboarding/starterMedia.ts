import type { StarterMedia } from '@flash/core/starters';
import type { Storage } from '@flash/platform';
import { putMediaListTracked } from '../state/recentMedia.ts';

/** The bytes of a starter photo (embedded base64 in the lazily loaded deck module). */
export function starterMediaBytes(media: StarterMedia): Uint8Array {
  return Uint8Array.from(atob(media.base64), (c) => c.charCodeAt(0));
}

/**
 * Stores starter photos in the media store, before the caller emits the `MediaAdded` events and
 * notes that use them (a seed, or the starter-deck upgrade). Only `hashes` are stored, when given.
 */
export function storeStarterMedia(
  storage: Storage,
  media: readonly StarterMedia[],
  hashes?: ReadonlySet<string>,
): Promise<void> {
  const wanted = hashes === undefined ? media : media.filter((m) => hashes.has(m.hash));
  return putMediaListTracked(
    storage,
    wanted.map((m) => ({ hash: m.hash, mime: m.mime, bytes: starterMediaBytes(m) })),
  );
}
