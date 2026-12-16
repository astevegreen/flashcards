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

  it('offers no key field and no restore in a build nothing can unlock (the web demo)', async () => {
    const c = await mount({ ...purchase(), noUnlock: true });
    expect(c.querySelector('[data-testid="license-status-badge"]')?.textContent).toContain('Free');
    expect(c.querySelector('[data-testid="license-key-input"]')).toBeNull();
    expect(c.querySelector('[data-testid="license-restore-btn"]')).toBeNull();
  });

  it('offers the key field when the build accepts licence keys', async () => {
    const c = await mount(purchase());
    expect(c.querySelector('[data-testid="license-keys-off"]')).toBeNull();
    expect(c.querySelector('[data-testid="license-key-input"]')).not.toBeNull();
  });
});
