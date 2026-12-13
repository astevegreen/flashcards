// @vitest-environment happy-dom
import { createFreeTierEntitlement, type EntitlementState } from '@flash/core/license';
import type { Purchase, StoreCheckout, StoreUnlockOutcome } from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnlockAndSunsetCard } from '../src/packs/UnlockAndSunsetCard.tsx';
import {
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  type Mounted,
} from './helpers/app-harness.tsx';

// RL-1 (store half): App Store / Play builds sell the unlock from Settings at the store's price.

const storeUnlocked: EntitlementState = {
  ...createFreeTierEntitlement(),
  unlocked: true,
  source: 'store_iap',
  keyId: 'GPA.7',
};

/** A store build whose store the test answers: `buy` settles the purchase sheet. */
function fakeStoreBuild(options: { price?: string | undefined; checkout?: boolean } = {}) {
  let unlocked = false;
  let settle: ((answer: StoreUnlockOutcome['status'] | Error) => void) | undefined;
  const getEntitlement = async () => (unlocked ? storeUnlocked : createFreeTierEntitlement());
  const buyUnlock = vi.fn(
    () =>
      new Promise<StoreUnlockOutcome>((resolve, reject) => {
        settle = (answer) => {
          if (answer instanceof Error) return reject(answer);
          if (answer === 'unlocked') unlocked = true;
          void getEntitlement().then((entitlement) => resolve({ status: answer, entitlement }));
        };
      }),
  );
  const storeCheckout: StoreCheckout = {
    getProductPrice: async () => options.price,
    buyUnlock,
  };
  const restorePurchases = vi.fn(getEntitlement);
  const purchase = {
    isPersonalBuild: false,
    licenseKeysOffMessage: 'This build unlocks through the App Store or Google Play.',
    ...(options.checkout === false ? {} : { storeCheckout }),
    isUnlocked: async () => unlocked,
    restore: async () => unlocked,
    getEntitlement,
    purchaseUnlock: getEntitlement,
    restorePurchases,
    activateLicenseKey: async () => ({ valid: false, entitlement: await getEntitlement() }),
    clearLicenseKey: getEntitlement,
  } satisfies Purchase;
  return {
    purchase,
    buyUnlock,
    restorePurchases,
    answer: async (a: StoreUnlockOutcome['status'] | Error) => {
      await act(async () => {
        must(settle, 'an open purchase sheet')(a);
      });
      await flush();
    },
    unlockInStore: () => {
      unlocked = true;
    },
  };
}

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

async function mount(purchase: Purchase): Promise<HTMLElement> {
  const platform = createTestPlatform(undefined, { getPurchase: async () => purchase });
  mounted = await mountWithApp(<UnlockAndSunsetCard />, { platform });
  await flush();
  return mounted.container;
}

const q = (c: HTMLElement, id: string) => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const buyButton = (c: HTMLElement) =>
  must(q(c, 'store-buy-btn'), 'the buy button') as HTMLButtonElement;

async function tap(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
  await flush();
}

describe('the store buy button in Settings', () => {
  it("shows the store's localized price", async () => {
    const c = await mount(fakeStoreBuild({ price: '₩6,500' }).purchase);
    expect(buyButton(c).textContent).toBe('Unlock · ₩6,500');
    expect(q(c, 'license-restore-btn')).not.toBeNull();
  });

  it('still offers the unlock when the store cannot give a price', async () => {
    const c = await mount(fakeStoreBuild({ price: undefined }).purchase);
    expect(buyButton(c).textContent).toBe('Unlock');
  });

  it('is absent without a store checkout (web, desktop)', async () => {
    const c = await mount(fakeStoreBuild({ checkout: false }).purchase);
    expect(q(c, 'store-buy-btn')).toBeNull();
    expect(q(c, 'license-restore-btn')).not.toBeNull();
  });

  it('waits for the store while the purchase runs, then unlocks', async () => {
    const store = fakeStoreBuild({ price: '$4.99' });
    const c = await mount(store.purchase);
    await tap(buyButton(c));
    expect(store.buyUnlock).toHaveBeenCalledTimes(1);
    expect(buyButton(c).textContent).toBe('Waiting for the store…');
    expect(buyButton(c).disabled).toBe(true);
    expect(buyButton(c).getAttribute('aria-busy')).toBe('true');
    expect((q(c, 'license-restore-btn') as HTMLButtonElement).disabled).toBe(true);

    await store.answer('unlocked');
    expect(q(c, 'license-status-badge')?.textContent).toBe('Unlocked (Store IAP)');
    expect(q(c, 'license-feedback')?.textContent).toBe('Unlocked. Thank you!');
    expect(q(c, 'store-buy-btn')).toBeNull();
    expect(mounted?.app().entitlement.unlocked).toBe(true);
  });

  it('says a pending payment is pending and stays locked', async () => {
    const store = fakeStoreBuild({ price: '$4.99' });
    const c = await mount(store.purchase);
    await tap(buyButton(c));
    await store.answer('pending');
    expect(q(c, 'license-feedback')?.textContent).toMatch(/^Payment pending\./);
    expect(q(c, 'license-error')).toBeNull();
    expect(buyButton(c).disabled).toBe(false);
    expect(buyButton(c).textContent).toBe('Unlock · $4.99');
    expect(mounted?.app().entitlement.unlocked).toBe(false);
  });

  it('says plainly that a cancelled purchase charged nothing', async () => {
    const store = fakeStoreBuild({ price: '$4.99' });
    const c = await mount(store.purchase);
    await tap(buyButton(c));
    await store.answer('cancelled');
    expect(q(c, 'license-error')?.textContent).toBe('Purchase cancelled. Nothing was charged.');
    expect(buyButton(c).disabled).toBe(false);
    expect(mounted?.app().entitlement.unlocked).toBe(false);
  });

  it('shows a plain error, not the store internals, when the purchase fails', async () => {
    const store = fakeStoreBuild({ price: '$4.99' });
    const c = await mount(store.purchase);
    await tap(buyButton(c));
    await store.answer(new Error('Purchase is not purchased (SERVICE_UNAVAILABLE)'));
    const error = q(c, 'license-error')?.textContent ?? '';
    expect(error).toMatch(/^The purchase didn't go through\./);
    expect(error).not.toMatch(/SERVICE_UNAVAILABLE/);
    expect(buyButton(c).disabled).toBe(false);
  });

  it('Restore Purchase unlocks a purchase the store already holds', async () => {
    const store = fakeStoreBuild({ price: '$4.99' });
    const c = await mount(store.purchase);
    store.unlockInStore();
    await tap(must(q(c, 'license-restore-btn'), 'the restore button'));
    expect(store.restorePurchases).toHaveBeenCalledTimes(1);
    expect(q(c, 'license-feedback')?.textContent).toBe('Purchase entitlement restored.');
    expect(q(c, 'license-status-badge')?.textContent).toBe('Unlocked (Store IAP)');
  });
});
