import type { CollectionState, EventFactory, KnownEvent } from '@flash/core';
import type { Storage } from '@flash/platform';
import { loadStarterDeck } from '@flash/core/starters';
import {
  buildStarterDeckUpgradeEvents,
  loadStarterLegacyGlosses,
  planStarterDeckUpgrade,
  starterDecksDueForUpgrade,
} from '@flash/core/starter-upgrade';

/**
 * The starter-deck upgrade at launch (see `packages/core/src/starters/upgrade.ts`): a starter
 * deck seeded from an older release gets the current release's text wherever the user left the
 * old generated text, once per release. Lazy-loaded only when the collection holds a starter
 * deck (§8); the deck content and the 1.0.0 gloss table load only when a deck is due. The factory
 * and `emitEvents` are read through refs after the awaits, so a reset meanwhile is respected.
 * Photos the upgrade adds are stored in `storage` before their events are emitted.
 */
export async function runStarterDeckUpgrade(
  getState: () => CollectionState,
  factory: { readonly current: EventFactory },
  emitEvents: { readonly current: (events: KnownEvent[]) => void },
  storage: Storage,
): Promise<void> {
  const due = starterDecksDueForUpgrade(getState());
  if (due.length === 0) return;
  const legacy = await loadStarterLegacyGlosses();
  for (const info of due) {
    const content = await loadStarterDeck(info.slug);
    const media = content.media ?? [];
    if (media.length > 0) {
      const planned = planStarterDeckUpgrade(getState(), info, content, legacy);
      // Loaded on demand, not statically: a chunk two lazy chunks share would add its name to the
      // initial chunk's preload lists (§8).
      const { storeStarterMedia } = await import('./starterMedia.ts');
      await storeStarterMedia(storage, media, new Set(planned?.media.map((m) => m.hash)));
    }
    // Planned against the state after the awaits, so nothing applied meanwhile is overwritten.
    const plan = planStarterDeckUpgrade(getState(), info, content, legacy);
    if (plan === undefined) continue;
    emitEvents.current(buildStarterDeckUpgradeEvents(factory.current, plan, Date.now()));
  }
}
