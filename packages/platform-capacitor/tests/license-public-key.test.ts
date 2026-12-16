import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalLicenseMessage, encodeLicenseKey } from '@flash/core/license';
import {
  LICENSE_PUBLIC_KEY_MISSING_REASON,
  PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX,
  WebLicensePurchase,
  webCryptoEd25519Provider,
} from '@flash/platform-web/purchase-license';
import {
  CapacitorSqliteStorage,
  CapacitorStorePurchase,
  createCapacitorPlatform,
} from '../src/index.ts';
import { STORE_LICENSE_KEYS_OFF_REASON } from '../src/purchase/store-purchase.ts';
import { InMemorySqliteDriver } from './support/in-memory-sqlite-driver.ts';

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function signedLicence(): Promise<{ key: string; publicKeyHex: string }> {
  const pair = (await webcrypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const publicKeyHex = hex(new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey)));
  const payload = {
    v: 1 as const,
    product: 'flashcards-unlock-v1' as const,
    edition: 'lifetime' as const,
    keyId: 'phone-key-1',
    issuedAt: 1_760_000_000_000,
  };
  const provisional = encodeLicenseKey(payload, new Uint8Array(64));
  const msg = canonicalLicenseMessage(provisional.split('.')[1] ?? '');
  const sig = new Uint8Array(
    await webcrypto.subtle.sign('Ed25519', pair.privateKey, new Uint8Array(msg).buffer),
  );
  return { key: encodeLicenseKey(payload, sig), publicKeyHex };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('licence public key (S12)', () => {
  it('web: no key or the old placeholder warns and refuses keys with a clear reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { key } = await signedLicence();
    for (const publicKeyHex of [undefined, PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX]) {
      warn.mockClear();
      const purchase = new WebLicensePurchase({
        storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
        isPersonalBuild: false,
        ...(publicKeyHex ? { publicKeyHex } : {}),
      });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(purchase.noUnlock).toBe(true);
      const res = await purchase.activateLicenseKey(key);
      expect(res.valid).toBe(false);
      expect(res.reason).toBe(LICENSE_PUBLIC_KEY_MISSING_REASON);
      expect(res.entitlement.unlocked).toBe(false);
    }
  });

  it('a personal build does not warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    new WebLicensePurchase({
      storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
      isPersonalBuild: true,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('store build with licence keys allowed: no key warns and refuses keys with a clear reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const purchase = new CapacitorStorePurchase({
      storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
      cryptoProvider: webCryptoEd25519Provider,
      allowLicenseKeys: true,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const res = await purchase.activateLicenseKey((await signedLicence()).key);
    expect(res.reason).toBe(LICENSE_PUBLIC_KEY_MISSING_REASON);
  });

  it('a normal IAP store build (licence keys off) does not warn about a missing key', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    new CapacitorStorePurchase({
      storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
      cryptoProvider: webCryptoEd25519Provider,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('Capacitor store builds refuse licence keys by default, even with a key and provider', async () => {
    const { key, publicKeyHex } = await signedLicence();
    const platform = createCapacitorPlatform({
      deviceId: 'phone',
      storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
      isPersonalBuild: false,
      licensePublicKeyHex: publicKeyHex,
      licenseCryptoProvider: webCryptoEd25519Provider,
    });
    const purchase = (await platform.getPurchase?.()) as CapacitorStorePurchase;
    const res = await purchase.activateLicenseKey(key);
    expect(res.valid).toBe(false);
    expect(res.reason).toBe(STORE_LICENSE_KEYS_OFF_REASON);
    expect(res.entitlement.unlocked).toBe(false);
  });

  it('a keys-off store build tells Settings how it unlocks; a keys-on build does not', () => {
    const storage = () => new CapacitorSqliteStorage(new InMemorySqliteDriver());
    const off = new CapacitorStorePurchase({ storage: storage() });
    expect(off.licenseKeysOffMessage).toBe(STORE_LICENSE_KEYS_OFF_REASON);
    expect(STORE_LICENSE_KEYS_OFF_REASON).toMatch(
      /App Store or Google Play, not with a licence key/,
    );
    const on = new CapacitorStorePurchase({
      storage: storage(),
      allowLicenseKeys: true,
      publicKeyHex: 'ab'.repeat(32),
      cryptoProvider: webCryptoEd25519Provider,
    });
    expect(on.licenseKeysOffMessage).toBeUndefined();
  });

  it('with licence keys allowed, Capacitor passes the key and provider through so a phone can activate', async () => {
    const { key, publicKeyHex } = await signedLicence();
    const platform = createCapacitorPlatform({
      deviceId: 'phone',
      storage: new CapacitorSqliteStorage(new InMemorySqliteDriver()),
      isPersonalBuild: false,
      licensePublicKeyHex: publicKeyHex,
      licenseCryptoProvider: webCryptoEd25519Provider,
      allowLicenseKeys: true,
    });
    const purchase = (await platform.getPurchase?.()) as CapacitorStorePurchase;
    const res = await purchase.activateLicenseKey(key);
    expect(res.reason).toBeUndefined();
    expect(res.valid).toBe(true);
    expect(res.entitlement).toMatchObject({ unlocked: true, source: 'license_key' });
  });
});
