// @vitest-environment happy-dom
// Decks › Archived Decks › Restore Deck on the free tier (one deck of your own): a starter deck
// never counts toward the allowance, so it restores even when the allowance is used; a deck of
// the user's own is refused with the limit message and stays archived.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  type FlashEvent,
} from '@flash/core';
import type { EntitlementState, Purchase } from '@flash/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { click, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
  localStorage.clear();
});

const freeTier = { unlocked: false, personalBuild: false } as EntitlementState;
const purchase: Purchase = {
  isPersonalBuild: false,
  isUnlocked: async () => false,
  restore: async () => false,
  getEntitlement: async () => freeTier,
  purchaseUnlock: async () => freeTier,
  restorePurchases: async () => freeTier,
  activateLicenseKey: async () => ({ valid: false, entitlement: freeTier }),
  clearLicenseKey: async () => freeTier,
};

const STARTER = 'deck-starter';
const OWN_ARCHIVED = 'deck-own-archived';

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 10_000, interval: 20 },
  );

/** One live deck of the user's own (the free allowance, used), plus two archived decks. */
function collection(): FlashEvent[] {
  const f = createEventFactory('dev-r', 0, createHlcState('dev-r', Date.UTC(2026, 11, 1)));
  const deck = (deck_id: string, name: string, source?: { package_id: string }) =>
    f.create('DeckCreated', {
      deck_id,
      name,
      note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
      language: 'ko',
      ...(source ? { source: { kind: 'native', ...source } } : {}),
    });
  return [
    deck('deck-live', 'Live words'),
    deck(STARTER, 'Starter words', { package_id: 'flash-starter:ko-test' }),
    f.create('DeckSettingsChanged', { deck_id: STARTER, archived: true }),
    deck(OWN_ARCHIVED, 'Own old words'),
    f.create('DeckSettingsChanged', { deck_id: OWN_ARCHIVED, archived: true }),
  ];
}

async function openArchived() {
  mounted = await mountWithApp(<LibraryScreen onStudyDeck={() => {}} />, {
    platform: createTestPlatform(createMemoryStorage(), { getPurchase: async () => purchase }),
    initialEvents: collection(),
  });
  const m = mounted;
  await whenLaunchCheckDone(10_000);
  await click(
    await settle(() =>
      must(
        m.container.querySelector<HTMLButtonElement>('[data-testid="toggle-archived-decks-btn"]'),
        'the archived toggle',
      ),
    ),
  );
  return m;
}

const restoreBtn = (m: Mounted, id: string) =>
  must(
    m.container.querySelector<HTMLButtonElement>(`[data-testid="restore-deck-btn-${id}"]`),
    'the Restore Deck button',
  );

describe('restoring an archived deck on the free tier', () => {
  it('restores a starter deck although the free allowance is used', async () => {
    const m = await openArchived();
    // Wait for the free-tier entitlement to load, or the personal-build default would allow all.
    await settle(() => expect(m.app().entitlement.personalBuild).toBe(false));
    await click(restoreBtn(m, STARTER));
    await settle(() => expect(m.app().state.decks.get(STARTER)?.archived).toBeFalsy());
    expect(m.container.querySelector('[data-testid="library-status"]')?.textContent).toBe(
      'Restored deck "Starter words" with full review history.',
    );
    expect(m.container.querySelector('[role="alert"]')).toBeNull();
    expect(m.container.querySelector(`[data-testid="archived-deck-row-${STARTER}"]`)).toBeNull();
  }, 30_000);

  it("refuses a deck of the user's own with the limit message and leaves it archived", async () => {
    const m = await openArchived();
    await settle(() => expect(m.app().entitlement.personalBuild).toBe(false));
    await click(restoreBtn(m, OWN_ARCHIVED));
    await settle(() =>
      expect(m.container.querySelector('[role="alert"]')?.textContent).toContain(
        'The free tier includes one deck of your own',
      ),
    );
    expect(m.app().state.decks.get(OWN_ARCHIVED)?.archived).toBe(true);
    expect(m.container.querySelector('[data-testid="library-status"]')).toBeNull();
    expect(
      m.container.querySelector(`[data-testid="archived-deck-row-${OWN_ARCHIVED}"]`),
    ).not.toBeNull();
  }, 30_000);
});
