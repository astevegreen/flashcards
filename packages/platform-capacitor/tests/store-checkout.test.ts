import type { StoreCheckout } from '@flash/platform';
import { describe, expect, it, vi } from 'vitest';
import { CapacitorSqliteStorage } from '../src/index.ts';
import {
  CapacitorStorePurchase,
  storePurchaseRefusal,
  type StoreBillingPlugin,
  type StorePurchaseResult,
} from '../src/purchase/store-purchase.ts';
import { InMemorySqliteDriver } from './support/in-memory-sqlite-driver.ts';

function fakePlugin(
  answer: StorePurchaseResult | Error,
  owned: string[] = [],
  price: string | Error = '$4.99',
): StoreBillingPlugin {
  return {
    purchaseNonConsumable: vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    }),
    queryEntitlements: async () => owned,
    getProductPrice: vi.fn(async () => {
      if (price instanceof Error) throw price;
      return price;
    }),
  };
}

function storeBuild(plugin?: StoreBillingPlugin, isPersonalBuild = false) {
  return new CapacitorStorePurchase({
    storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
    isPersonalBuild,
    ...(plugin ? { billingPlugin: plugin } : {}),
  });
}

function checkoutOf(purchase: CapacitorStorePurchase): StoreCheckout {
  if (!purchase.storeCheckout) throw new Error('expected a store checkout');
  return purchase.storeCheckout;
}

describe('store checkout (App Store / Play buy button)', () => {
  it('offers a checkout only with the store billing plugin, and never in a personal build', () => {
    expect(storeBuild(fakePlugin({ purchased: true })).storeCheckout).toBeDefined();
    expect(storeBuild().storeCheckout).toBeUndefined();
    expect(storeBuild(fakePlugin({ purchased: true }), true).storeCheckout).toBeUndefined();
  });

  it("asks the store for the unlock's localized price", async () => {
    const plugin = fakePlugin({ purchased: true }, [], '₩6,500');
    expect(await storeBuild(plugin).storeCheckout?.getProductPrice()).toBe('₩6,500');
    expect(plugin.getProductPrice).toHaveBeenCalledWith('unlock_full');
  });

  it('a price the store cannot give (offline) is undefined, not an error', async () => {
    const plugin = fakePlugin({ purchased: true }, [], new Error('Billing unavailable'));
    expect(await storeBuild(plugin).storeCheckout?.getProductPrice()).toBeUndefined();
  });

  it('a completed purchase unlocks as a store unlock', async () => {
    const purchase = storeBuild(fakePlugin({ purchased: true, transactionId: 'GPA.7' }));
    const outcome = await checkoutOf(purchase).buyUnlock();
    expect(outcome.status).toBe('unlocked');
    expect(outcome.entitlement).toMatchObject({
      unlocked: true,
      source: 'store_iap',
      keyId: 'GPA.7',
    });
    expect((await purchase.getEntitlement()).unlocked).toBe(true);
  });

  it('a pending Play purchase does not unlock', async () => {
    const purchase = storeBuild(fakePlugin({ purchased: false, pending: true }));
    const outcome = await checkoutOf(purchase).buyUnlock();
    expect(outcome.status).toBe('pending');
    expect(outcome.entitlement.unlocked).toBe(false);
  });

  it('a pending purchase unlocks at Restore once the store lists it', async () => {
    const storage = new CapacitorSqliteStorage(new InMemorySqliteDriver());
    const pending = new CapacitorStorePurchase({
      storage,
      billingPlugin: fakePlugin({ purchased: false, pending: true }, []),
    });
    await checkoutOf(pending).buyUnlock();
    const cleared = new CapacitorStorePurchase({
      storage,
      billingPlugin: fakePlugin({ purchased: false }, ['unlock_full']),
    });
    expect((await cleared.restorePurchases()).unlocked).toBe(true);
  });

  it('a cancelled purchase changes nothing', async () => {
    const purchase = storeBuild(fakePlugin({ purchased: false, cancelled: true }));
    const outcome = await checkoutOf(purchase).buyUnlock();
    expect(outcome.status).toBe('cancelled');
    expect((await purchase.getEntitlement()).unlocked).toBe(false);
  });

  it('a product the account already owns is restored', async () => {
    const owned = storeBuild(fakePlugin({ purchased: false, alreadyOwned: true }, ['unlock_full']));
    expect((await checkoutOf(owned).buyUnlock()).status).toBe('unlocked');
    const stillPaying = storeBuild(fakePlugin({ purchased: false, alreadyOwned: true }, []));
    expect((await checkoutOf(stillPaying).buyUnlock()).status).toBe('pending');
  });

  it('a store failure throws and leaves the app locked', async () => {
    const failing = storeBuild(fakePlugin(new Error('SERVICE_UNAVAILABLE')));
    await expect(checkoutOf(failing).buyUnlock()).rejects.toThrow('SERVICE_UNAVAILABLE');
    expect((await failing.getEntitlement()).unlocked).toBe(false);
    const unanswered = storeBuild(fakePlugin({ purchased: false }));
    await expect(checkoutOf(unanswered).buyUnlock()).rejects.toThrow(/did not complete/);
  });
});

describe("reading the purchase sheet's refusals", () => {
  const refusal = (code: string | undefined, message: string) =>
    storePurchaseRefusal(Object.assign(new Error(message), code ? { code } : {}));

  it('reads Play Billing response codes', () => {
    expect(refusal('USER_CANCELED', 'Purchase is not purchased')).toEqual({
      purchased: false,
      cancelled: true,
    });
    expect(refusal('ITEM_ALREADY_OWNED', 'Purchase is not purchased')).toEqual({
      purchased: false,
      alreadyOwned: true,
    });
    expect(refusal(undefined, 'Purchase is pending')).toEqual({ purchased: false, pending: true });
  });

  it('reads StoreKit rejections', () => {
    expect(refusal(undefined, 'User cancelled')?.cancelled).toBe(true);
    expect(refusal(undefined, 'Transaction pending')?.pending).toBe(true);
  });

  it('leaves a real failure a failure', () => {
    expect(refusal('SERVICE_UNAVAILABLE', 'Purchase is not purchased')).toBeUndefined();
    expect(refusal(undefined, 'Network error')).toBeUndefined();
    expect(storePurchaseRefusal('boom')).toBeUndefined();
    expect(storePurchaseRefusal(null)).toBeUndefined();
  });
});
