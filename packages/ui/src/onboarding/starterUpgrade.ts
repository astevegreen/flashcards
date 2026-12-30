import type { CollectionState, EventFactory, KnownEvent } from '@flash/core';
import type { Storage } from '@flash/platform';
import { loadStarterDeck } from '@flash/core/starters';
import {
  buildStarterDeckUpgradeEvents,
  loadStarterLegacyGlosses,
  loadStarterLegacyTags,
  planStarterDeckUpgrade,
  starterDecksDueForUpgrade,
} from '@flash/core/starter-upgrade';

/**
 * The starter-deck upgrade at launch (see `packages/core/src/starters/upgrade.ts`): a starter
 * deck seeded from an older release gets the current release's text wherever the user left the
 * old generated text, once per release. Lazy-loaded only when the collection holds a starter
 * deck (§8); the deck content and the older releases' tables load only when a deck is due. The factory
 * and `emitEvents` are read through refs after the awaits, so a reset meanwhile is respected.
 * Every photo of a due deck is stored in `storage` before any planning, so whatever the final
 * plan emits `MediaAdded` for (a sync may land during the awaits) already has its bytes. A photo
 * no note ends up using stays an unreferenced blob, as an unused import's would.
 */
export async function runStarterDeckUpgrade(
  getState: () => CollectionState,
  factory: { readonly current: EventFactory },
  emitEvents: { readonly current: (events: KnownEvent[]) => void },
  storage: Storage,
): Promise<void> {
  const due = starterDecksDueForUpgrade(getState());
  if (due.length === 0) return;
  const [legacyGlosses, legacyTags, contents] = await Promise.all([
    loadStarterLegacyGlosses(),
    loadStarterLegacyTags(),
    Promise.all(due.map((info) => loadStarterDeck(info.slug))),
  ]);
  const media = contents.flatMap((content) => content.media ?? []);
  if (media.length > 0) {
    // Loaded on demand, not statically: a chunk two lazy chunks share would add its name to the
    // initial chunk's preload lists (§8).
    const { storeStarterMedia } = await import('./starterMedia.ts');
    await storeStarterMedia(storage, media);
  }
  // Planned against the state after the last await, so nothing applied meanwhile is overwritten.
  due.forEach((info, i) => {
    const content = contents[i];
    const plan =
      content && planStarterDeckUpgrade(getState(), info, content, legacyGlosses, legacyTags);
    if (plan === undefined) return;
    emitEvents.current(buildStarterDeckUpgradeEvents(factory.current, plan, Date.now()));
  });
}
