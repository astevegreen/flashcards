// @vitest-environment happy-dom
import type { EntitlementState, Purchase } from '@flash/platform';
import { act, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { UnlockAndSunsetCard } from '../src/packs/UnlockAndSunsetCard.tsx';
import { createTestPlatform, flush, mountWithApp, type Mounted } from './helpers/app-harness.tsx';

const freeTier: EntitlementState = { unlocked: false, personalBuild: false } as EntitlementState;

function purchase(licenseKeysOffMessage?: string): Purchase {
  return {
    isPersonalBuild: false,
    ...(licenseKeysOffMessage ? { licenseKeysOffMessage } : {}),
    isUnlocked: async () => false,
    restore: async () => false,
    getEntitlement: async () => freeTier,
    purchaseUnlock: async () => freeTier,
    restorePurchases: async () => freeTier,
    activateLicenseKey: async () => ({ valid: false, entitlement: freeTier }),
    clearLicenseKey: async () => freeTier,
  };
}

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

async function mount(p: Purchase): Promise<HTMLElement> {
  const platform = createTestPlatform(undefined, { getPurchase: async () => p });
  mounted = await mountWithApp(<UnlockAndSunsetCard />, { platform });
  return mounted.container;
}

describe('Settings licence card in a build that refuses licence keys', () => {
  it('says how the build unlocks in place of the key field', async () => {
    const message =
      'This build unlocks through the store you installed it from, not with a licence key.';
    const c = await mount(purchase(message));
    expect(c.querySelector('[data-testid="license-keys-off"]')?.textContent).toBe(message);
    expect(c.querySelector('[data-testid="license-key-input"]')).toBeNull();
    expect(c.querySelector('[data-testid="license-activate-btn"]')).toBeNull();
    expect(c.querySelector('[data-testid="license-restore-btn"]')).not.toBeNull();
  });

  it('the web demo points to the apps, with no key field and no restore', async () => {
    const demo: EntitlementState = { ...freeTier, edition: 'web_demo' };
    const c = await mount({ ...purchase(), getEntitlement: async () => demo });
    expect(c.querySelector('[data-testid="license-status-badge"]')?.textContent).toBe(
      'Web demo (one deck of your own + starter decks)',
    );
    expect(c.querySelector('[data-testid="web-demo-note"]')?.textContent).toContain(
      'free desktop app',
    );
    expect(c.textContent).not.toContain('One-time unlock:');
    expect(c.querySelector('[data-testid="license-key-input"]')).toBeNull();
    expect(c.querySelector('[data-testid="license-restore-btn"]')).toBeNull();
  });

  it('the desktop app calls itself free, not a personal build', async () => {
    const desktop: EntitlementState = {
      ...freeTier,
      unlocked: true,
      personalBuild: true,
      edition: 'desktop',
    };
    const c = await mount({ ...purchase(), getEntitlement: async () => desktop });
    expect(c.querySelector('[data-testid="license-status-badge"]')?.textContent).toBe(
      'Desktop edition — free',
    );
    expect(c.textContent).toContain(
      'Unlimited decks and cloud sync are included. Your data stays yours.',
    );
    expect(c.textContent).not.toContain('One-time unlock:');
    expect(c.querySelector('[data-testid="license-key-input"]')).toBeNull();
  });

  it('offers the key field when the build accepts licence keys', async () => {
    const c = await mount(purchase());
    expect(c.querySelector('[data-testid="license-keys-off"]')).toBeNull();
    expect(c.querySelector('[data-testid="license-key-input"]')).not.toBeNull();
  });

  describe('while the purchase is still loading', () => {
    /** Opens the card after launch, once the app knows the entitlement. */
    let openCard: (() => void) | undefined;
    function CardLater() {
      const [open, setOpen] = useState(false);
      openCard = () => setOpen(true);
      return open ? <UnlockAndSunsetCard /> : null;
    }

    /** Mounts with a quick `getPurchase`, then opens the card with it held until `release`. */
    async function mountHeld(p: Purchase): Promise<{ c: HTMLElement; release: () => void }> {
      let release = () => {};
      const held = new Promise<Purchase>((resolve) => {
        release = () => resolve(p);
      });
      let holding = false;
      const platform = createTestPlatform(undefined, {
        getPurchase: async () => (holding ? held : p),
      });
      mounted = await mountWithApp(<CardLater />, { platform });
      await flush();
      holding = true;
      await act(async () => openCard?.());
      await flush();
      return { c: mounted.container, release: () => release() };
    }

    it('never flashes the key field in a build that refuses keys', async () => {
      const message = 'This build unlocks through the store, not with a licence key.';
      const { c, release } = await mountHeld(purchase(message));
      expect(c.querySelector('[data-testid="license-restore-btn"]')).not.toBeNull();
      expect(c.querySelector('[data-testid="license-key-input"]')).toBeNull();

      await act(async () => release());
      await flush();
      expect(c.querySelector('[data-testid="license-keys-off"]')?.textContent).toBe(message);
      expect(c.querySelector('[data-testid="license-key-input"]')).toBeNull();
    });

    it('shows the key field once a build that takes keys answers', async () => {
      const { c, release } = await mountHeld(purchase());
      expect(c.querySelector('[data-testid="license-key-input"]')).toBeNull();

      await act(async () => release());
      await flush();
      expect(c.querySelector('[data-testid="license-key-input"]')).not.toBeNull();
    });
  });
});
