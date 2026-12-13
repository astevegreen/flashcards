import { describe, expect, it, vi } from 'vitest';
import { CapacitorSqliteStorage } from '../src/index.ts';
import { createStoreBillingPlugin, type NativePurchasesApi } from '../src/native/plugins.ts';
import { CapacitorStorePurchase } from '../src/purchase/store-purchase.ts';
import { InMemorySqliteDriver } from './support/in-memory-sqlite-driver.ts';

interface FakeTx {
  transactionId?: string;
  productIdentifier?: string;
  purchaseState?: string;
  revocationDate?: string;
  isActive?: boolean;
  isAcknowledged?: boolean;
  purchaseToken?: string;
}

/** A fake `@capgo/native-purchases`: the purchase sheet answers `bought`, or rejects with it. */
function fakeNative(options: {
  bought?: FakeTx | Error;
  priceString?: string;
  owned?: FakeTx[];
  acknowledge?: Error;
}) {
  const api = {
    purchaseProduct: vi.fn(async () => {
      if (options.bought instanceof Error) throw options.bought;
      return { productIdentifier: 'unlock_full', ...options.bought };
    }),
    getProduct: vi.fn(async () => ({ product: { priceString: options.priceString ?? '' } })),
    getPurchases: vi.fn(async () => ({ purchases: options.owned ?? [] })),
    acknowledgePurchase: vi.fn(async () => {
      if (options.acknowledge) throw options.acknowledge;
    }),
  };
  return { api, plugin: createStoreBillingPlugin(api as unknown as NativePurchasesApi) };
}

const rejection = (message: string, code?: string) =>
  Object.assign(new Error(message), code ? { code } : {});

describe('createStoreBillingPlugin: the purchase sheet', () => {
  it('buys the product as a non-consumable the plugin acknowledges', async () => {
    const { api, plugin } = fakeNative({ bought: { transactionId: 'GPA.1', purchaseState: '1' } });
    await plugin.purchaseNonConsumable('unlock_full');
    expect(api.purchaseProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        productIdentifier: 'unlock_full',
        isConsumable: false,
        autoAcknowledgePurchases: true,
      }),
    );
  });

  it("Play's PURCHASED ('1') is a completed purchase", async () => {
    const { plugin } = fakeNative({ bought: { transactionId: 'GPA.1', purchaseState: '1' } });
    expect(await plugin.purchaseNonConsumable('unlock_full')).toEqual({
      purchased: true,
      transactionId: 'GPA.1',
    });
  });

  it('an App Store transaction (no purchaseState) is a completed purchase', async () => {
    const { plugin } = fakeNative({ bought: { transactionId: '2000001' } });
    expect(await plugin.purchaseNonConsumable('unlock_full')).toEqual({
      purchased: true,
      transactionId: '2000001',
    });
  });

  it.each([
    ["Play's PENDING ('2')", '2'],
    ["Play's UNSPECIFIED_STATE ('0')", '0'],
    ['a state this code does not know', '9'],
  ])('%s is pending, never purchased', async (_name, purchaseState) => {
    const { plugin } = fakeNative({ bought: { transactionId: 'GPA.1', purchaseState } });
    expect(await plugin.purchaseNonConsumable('unlock_full')).toEqual({
      purchased: false,
      transactionId: 'GPA.1',
      pending: true,
    });
  });

  it('a revoked transaction is neither purchased nor pending', async () => {
    const { plugin } = fakeNative({
      bought: { transactionId: '2000001', revocationDate: '2026-11-20T00:00:00Z' },
    });
    expect(await plugin.purchaseNonConsumable('unlock_full')).toEqual({
      purchased: false,
      transactionId: '2000001',
    });
  });

  it.each([
    ['Play cancel', rejection('User canceled', 'USER_CANCELED'), { cancelled: true }],
    ['StoreKit cancel', rejection('User cancelled'), { cancelled: true }],
    ['Play already owned', rejection('Owned', 'ITEM_ALREADY_OWNED'), { alreadyOwned: true }],
    ['Play pending', rejection('Purchase is pending'), { pending: true }],
    ['StoreKit Ask to Buy', rejection('Transaction pending'), { pending: true }],
  ])('a %s rejection is an answer', async (_name, err, answer) => {
    const { plugin } = fakeNative({ bought: err });
    expect(await plugin.purchaseNonConsumable('unlock_full')).toEqual({
      purchased: false,
      ...answer,
    });
  });

  it('any other rejection is a failure', async () => {
    const err = rejection('Purchase is not purchased', 'PURCHASE_STATE_0');
    const { plugin } = fakeNative({ bought: err });
    await expect(plugin.purchaseNonConsumable('unlock_full')).rejects.toBe(err);
  });
});

describe('createStoreBillingPlugin: price and entitlements', () => {
  it("returns the store's localized price, and undefined for an empty one", async () => {
    expect(await fakeNative({ priceString: '₩6,500' }).plugin.getProductPrice('unlock_full')).toBe(
      '₩6,500',
    );
    expect(
      await fakeNative({ priceString: '' }).plugin.getProductPrice('unlock_full'),
    ).toBeUndefined();
  });

  it('lists only completed purchases and acknowledges ones that cleared later', async () => {
    const { api, plugin } = fakeNative({
      owned: [
        {
          productIdentifier: 'unlock_full',
          transactionId: 'GPA.1',
          purchaseState: '1',
          isAcknowledged: false,
          purchaseToken: 'tok-1',
        },
        {
          productIdentifier: 'pending_one',
          transactionId: 'GPA.2',
          purchaseState: '2',
          isAcknowledged: false,
          purchaseToken: 'tok-2',
        },
        { productIdentifier: 'refunded', transactionId: '2000002', revocationDate: '2026-11-20' },
      ],
    });
    expect(await plugin.queryEntitlements()).toEqual(['unlock_full']);
    expect(api.acknowledgePurchase).toHaveBeenCalledTimes(1);
    expect(api.acknowledgePurchase).toHaveBeenCalledWith({ purchaseToken: 'tok-1' });
  });

  it('a failed acknowledge still lists the purchase', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { plugin } = fakeNative({
      owned: [
        {
          productIdentifier: 'unlock_full',
          transactionId: 'GPA.1',
          purchaseState: '1',
          isAcknowledged: false,
          purchaseToken: 'tok-1',
        },
      ],
      acknowledge: new Error('offline'),
    });
    expect(await plugin.queryEntitlements()).toEqual(['unlock_full']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('the buy button on a pending Play order', () => {
  it("says pending (not 'try again') and does not unlock", async () => {
    const { api, plugin } = fakeNative({ bought: { transactionId: 'GPA.1', purchaseState: '2' } });
    const purchase = new CapacitorStorePurchase({
      storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
      billingPlugin: plugin,
    });
    const outcome = await purchase.storeCheckout?.buyUnlock();
    expect(outcome?.status).toBe('pending');
    expect(outcome?.entitlement.unlocked).toBe(false);
    expect(await purchase.isUnlocked()).toBe(false);
    expect(api.purchaseProduct).toHaveBeenCalledTimes(1);
  });
});
