// @vitest-environment happy-dom
import type { EntitlementState, Purchase } from '@flash/platform';
import { afterEach, describe, expect, it } from 'vitest';
import { UnlockAndSunsetCard } from '../src/packs/UnlockAndSunsetCard.tsx';
import { createTestPlatform, mountWithApp, type Mounted } from './helpers/app-harness.tsx';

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
});
