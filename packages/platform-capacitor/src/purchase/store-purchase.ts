import {
  createFreeTierEntitlement,
  createPersonalEntitlement,
  UNLOCK_PRODUCT_ID,
  verifyEd25519LicenseKey,
  type Ed25519CryptoProvider,
  type EntitlementState,
  type LicenseVerifyResult,
} from '@flash/core/license';
import {
  STORE_ENTITLEMENT_KV_KEY,
  type Purchase,
  type Storage,
  type StoreCheckout,
  type StoreUnlockOutcome,
} from '@flash/platform';
import {
  LICENSE_PUBLIC_KEY_MISSING_REASON,
  usableLicensePublicKey,
  warnLicensePublicKeyMissing,
} from '@flash/platform-web/purchase-license';

/** What the store's purchase sheet answered. Anything else it can't answer throws. */
export interface StorePurchaseResult {
  /** A completed (paid, not revoked) purchase. */
  purchased: boolean;
  transactionId?: string;
  /** Play took the order but not the payment yet; iOS Ask to Buy waits for a parent. */
  pending?: boolean;
  /** The user closed the purchase sheet. */
  cancelled?: boolean;
  /** Play: this account already owns the product, so the app should restore it. */
  alreadyOwned?: boolean;
}

export interface StoreBillingPlugin {
  /** StoreKit 2 (iOS) or Play Billing v7 (Android) direct non-consumable purchase flow. */
  purchaseNonConsumable(productId: string): Promise<StorePurchaseResult>;
  /** Queries current non-consumable entitlements directly from Apple App Store / Google Play. */
  queryEntitlements(): Promise<string[]>;
  /** The store's localized price string for a product ("$4.99"); undefined when it has none. */
  getProductPrice(productId: string): Promise<string | undefined>;
}

/**
 * Reads the purchase sheet's refusals that are answers, not failures, from the error
 * `@capgo/native-purchases` rejects with: Play rejects with a Billing response code
 * (`USER_CANCELED`, `ITEM_ALREADY_OWNED`) or "Purchase is pending"; StoreKit with
 * "User cancelled" or "Transaction pending". Undefined for a real failure.
 */
export function storePurchaseRefusal(err: unknown): StorePurchaseResult | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const { code, message } = err as { code?: unknown; message?: unknown };
  const text = typeof message === 'string' ? message : '';
  if (code === 'USER_CANCELED' || /user cancel/i.test(text)) {
    return { purchased: false, cancelled: true };
  }
  if (code === 'ITEM_ALREADY_OWNED') return { purchased: false, alreadyOwned: true };
  if (/pending/i.test(text)) return { purchased: false, pending: true };
  return undefined;
}

/** The fields of a `@capgo/native-purchases` transaction that say whether it is complete. */
export interface StoreTransactionState {
  transactionId?: string;
  /**
   * Android only: Play Billing's `Purchase.PurchaseState` as a string. `"1"` is PURCHASED, `"2"`
   * is PENDING (e.g. a cash payment not yet made), `"0"` is UNSPECIFIED_STATE.
   */
  purchaseState?: string;
  /** iOS only: set when Apple revoked the transaction (a refund). */
  revocationDate?: string;
  isActive?: boolean;
  /** Android only: Play refunds a purchase that isn't acknowledged within 3 days. */
  isAcknowledged?: boolean;
  /** Android only: the token `acknowledgePurchase` takes. */
  purchaseToken?: string;
}

/**
 * True for a purchase that should unlock: it has a transaction, and on Android its payment has
 * cleared (S8: a pending Play purchase used to unlock at once), and on iOS it isn't revoked.
 */
export function isCompletedStorePurchase(tx: StoreTransactionState): boolean {
  if (!tx.transactionId) return false;
  if (tx.purchaseState !== undefined && tx.purchaseState !== '1') return false;
  return !isRevokedStorePurchase(tx);
}

function isRevokedStorePurchase(tx: StoreTransactionState): boolean {
  return Boolean(tx.revocationDate) || tx.isActive === false;
}

/**
 * True for a transaction the store took but that is not complete yet and not revoked: Play's
 * PENDING (`"2"`), or any state it may add later. It never unlocks, and the user is told to wait
 * rather than to try again, so nobody pays twice for an order Play still holds.
 */
export function isPendingStorePurchase(tx: StoreTransactionState): boolean {
  if (!tx.transactionId) return false;
  return !isCompletedStorePurchase(tx) && !isRevokedStorePurchase(tx);
}

/**
 * Tokens of completed Play purchases nobody acknowledged yet: a purchase that was still pending at
 * checkout clears later, outside the purchase flow that acknowledges it, and Play refunds it after
 * 3 days unless the app acknowledges it.
 */
export function unacknowledgedPlayTokens(txs: readonly StoreTransactionState[]): string[] {
  return txs
    .filter((tx) => isCompletedStorePurchase(tx) && tx.isAcknowledged === false)
    .flatMap((tx) => (tx.purchaseToken ? [tx.purchaseToken] : []));
}

const RESTORED_TRANSACTION_ID = 'restored-store-entitlement';

interface CachedStoreEntitlement {
  unlocked: boolean;
  transactionId?: string;
  verifiedAt: number;
  /** What unlocked this device. Only a store unlock is the store's to take back (S8). */
  via?: 'store' | 'license_key';
}

/**
 * Entries saved before S8 have no `via`. Only Restore Purchases wrote a fixed transaction id, so
 * that one is a store unlock; any other is treated as a licence key, which is never re-checked
 * (no screen started a store purchase before S8).
 */
function isStoreUnlock(cached: CachedStoreEntitlement): boolean {
  return cached.via ? cached.via === 'store' : cached.transactionId === RESTORED_TRANSACTION_ID;
}

/** Why a store build refuses licence keys while `allowLicenseKeys` is off (the default). */
export const STORE_LICENSE_KEYS_OFF_REASON =
  'This build unlocks through the App Store or Google Play, not with a licence key.';

/**
 * StoreKit 2 / Google Play Billing non-consumable `unlock_full` adapter (§12.1, §15 Phase 8).
 * Caches verified purchase entitlement on-device so full unlock works 100% offline.
 */
export class CapacitorStorePurchase implements Purchase {
  readonly isPersonalBuild: boolean;
  private readonly storage: Storage;
  private readonly billingPlugin?: StoreBillingPlugin;
  private readonly publicKeyHex: string | undefined;
  private readonly cryptoProvider?: Ed25519CryptoProvider;
  private readonly allowLicenseKeys: boolean;
  readonly licenseKeysOffMessage?: string;
  readonly storeCheckout?: StoreCheckout;

  constructor(options: {
    storage: Storage;
    isPersonalBuild?: boolean;
    billingPlugin?: StoreBillingPlugin;
    publicKeyHex?: string;
    cryptoProvider?: Ed25519CryptoProvider;
    /**
     * Lets a licence key bought outside the App Store / Play unlock this store build. Off by
     * default: store rules (App Store guideline 3.1.1) restrict that, so it is the owner's call.
     */
    allowLicenseKeys?: boolean;
  }) {
    this.storage = options.storage;
    this.isPersonalBuild = options.isPersonalBuild ?? false;
    if (options.billingPlugin) this.billingPlugin = options.billingPlugin;
    this.publicKeyHex = usableLicensePublicKey(options.publicKeyHex);
    if (options.cryptoProvider) this.cryptoProvider = options.cryptoProvider;
    this.allowLicenseKeys = options.allowLicenseKeys ?? false;
    if (!this.allowLicenseKeys) this.licenseKeysOffMessage = STORE_LICENSE_KEYS_OFF_REASON;
    const plugin = this.billingPlugin;
    if (plugin && !this.isPersonalBuild) {
      this.storeCheckout = {
        getProductPrice: () => plugin.getProductPrice(UNLOCK_PRODUCT_ID).catch(() => undefined),
        buyUnlock: () => this.buyStoreUnlock(plugin),
      };
    }
    // Only a build that offers licence keys needs the key; the normal IAP build stays quiet.
    if (this.allowLicenseKeys && !this.publicKeyHex && !this.isPersonalBuild) {
      warnLicensePublicKeyMissing();
    }
  }

  async getEntitlement(): Promise<EntitlementState> {
    if (this.isPersonalBuild) {
      return createPersonalEntitlement();
    }
    const cached = await this.readCache();
    if (cached?.unlocked) {
      return {
        unlocked: true,
        source: isStoreUnlock(cached) ? 'store_iap' : 'license_key',
        personalBuild: false,
        productId: UNLOCK_PRODUCT_ID,
        ...(cached.transactionId ? { keyId: cached.transactionId } : {}),
        verifiedAt: cached.verifiedAt,
      };
    }
    return createFreeTierEntitlement();
  }

  async isUnlocked(): Promise<boolean> {
    return (await this.getEntitlement()).unlocked;
  }

  async purchaseUnlock(): Promise<EntitlementState> {
    if (this.isPersonalBuild) return createPersonalEntitlement();
    if (!this.billingPlugin) {
      throw new Error('Native StoreKit 2 / Play Billing plugin is unavailable.');
    }
    const res = await this.billingPlugin.purchaseNonConsumable(UNLOCK_PRODUCT_ID);
    if (res.purchased) await this.saveStoreUnlock(res.transactionId);
    return this.getEntitlement();
  }

  /** The Settings buy button: tells a pending or cancelled purchase apart from a failed one. */
  private async buyStoreUnlock(plugin: StoreBillingPlugin): Promise<StoreUnlockOutcome> {
    const res = await plugin.purchaseNonConsumable(UNLOCK_PRODUCT_ID);
    if (res.purchased) {
      await this.saveStoreUnlock(res.transactionId);
      return { status: 'unlocked', entitlement: await this.getEntitlement() };
    }
    if (res.alreadyOwned) {
      // Play still owns an earlier purchase: unlock from it, or it is one still awaiting payment.
      const entitlement = await this.restorePurchases();
      return { status: entitlement.unlocked ? 'unlocked' : 'pending', entitlement };
    }
    if (res.pending) return { status: 'pending', entitlement: await this.getEntitlement() };
    if (res.cancelled) return { status: 'cancelled', entitlement: await this.getEntitlement() };
    throw new Error('The store did not complete the purchase.');
  }

  private async saveStoreUnlock(transactionId: string | undefined): Promise<void> {
    await this.storage.setKv(STORE_ENTITLEMENT_KV_KEY, {
      unlocked: true,
      via: 'store',
      ...(transactionId ? { transactionId } : {}),
      verifiedAt: Date.now(),
    } satisfies CachedStoreEntitlement);
  }

  async restore(): Promise<boolean> {
    const ent = await this.restorePurchases();
    return ent.unlocked;
  }

  async restorePurchases(): Promise<EntitlementState> {
    if (this.isPersonalBuild) return createPersonalEntitlement();
    if (this.billingPlugin) {
      await this.applyStoreAnswer(await this.billingPlugin.queryEntitlements());
    }
    return this.getEntitlement();
  }

  /**
   * Run at launch (S8): asks the store again, so a refunded or revoked store unlock locks and a
   * store purchase on a fresh install unlocks. A licence key is left alone, and a store check that
   * fails (offline, no store account) changes nothing.
   */
  async recheckStore(): Promise<EntitlementState> {
    if (this.isPersonalBuild || !this.billingPlugin) return this.getEntitlement();
    const cached = await this.readCache();
    if (cached?.unlocked && !isStoreUnlock(cached)) return this.getEntitlement();
    let owned: string[];
    try {
      owned = await this.billingPlugin.queryEntitlements();
    } catch {
      return this.getEntitlement();
    }
    await this.applyStoreAnswer(owned);
    return this.getEntitlement();
  }

  private readCache(): Promise<CachedStoreEntitlement | undefined> {
    return this.storage.getKv<CachedStoreEntitlement>(STORE_ENTITLEMENT_KV_KEY);
  }

  /** Makes the cached store unlock match what the store owns. A licence key is never touched. */
  private async applyStoreAnswer(owned: readonly string[]): Promise<void> {
    const cached = await this.readCache();
    if (cached?.unlocked && !isStoreUnlock(cached)) return;
    if (owned.includes(UNLOCK_PRODUCT_ID)) {
      await this.storage.setKv(STORE_ENTITLEMENT_KV_KEY, {
        unlocked: true,
        via: 'store',
        transactionId: cached?.transactionId ?? RESTORED_TRANSACTION_ID,
        verifiedAt: Date.now(),
      } satisfies CachedStoreEntitlement);
    } else if (cached) {
      await this.storage.deleteKv(STORE_ENTITLEMENT_KV_KEY);
    }
  }

  async activateLicenseKey(
    rawKey: string,
  ): Promise<LicenseVerifyResult & { entitlement: EntitlementState }> {
    if (!this.allowLicenseKeys) {
      return {
        valid: false,
        reason: STORE_LICENSE_KEYS_OFF_REASON,
        entitlement: await this.getEntitlement(),
      };
    }
    if (!this.publicKeyHex || !this.cryptoProvider) {
      return {
        valid: false,
        reason: this.publicKeyHex
          ? 'Ed25519 license key verifier not configured on store build.'
          : LICENSE_PUBLIC_KEY_MISSING_REASON,
        entitlement: await this.getEntitlement(),
      };
    }
    const verified = await verifyEd25519LicenseKey(rawKey, this.publicKeyHex, this.cryptoProvider);
    if (!verified.valid || !verified.payload) {
      return { ...verified, entitlement: await this.getEntitlement() };
    }
    const now = Date.now();
    await this.storage.setKv(STORE_ENTITLEMENT_KV_KEY, {
      unlocked: true,
      via: 'license_key',
      transactionId: verified.payload.keyId,
      verifiedAt: now,
    } satisfies CachedStoreEntitlement);
    return {
      valid: true,
      payload: verified.payload,
      entitlement: await this.getEntitlement(),
    };
  }

  async clearLicenseKey(): Promise<EntitlementState> {
    await this.storage.deleteKv(STORE_ENTITLEMENT_KV_KEY);
    return this.getEntitlement();
  }
}
