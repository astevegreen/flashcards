import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalLicenseMessage, encodeLicenseKey } from '../../core/src/license/index.ts';
import {
  createTauriPlatform,
  DESKTOP_LICENSE_KEYS_OFF_REASON,
  TauriDesktopLicensePurchase,
  TauriSqliteStorage,
} from '../src/index.ts';
import { memoryTauriDb } from './support/memory-tauri-db.ts';

async function signedLicence(): Promise<{ key: string; publicKeyHex: string }> {
  const pair = (await webcrypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const publicKeyHex = [...new Uint8Array(await webcrypto.subtle.exportKey('raw', pair.publicKey))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const payload = {
    v: 1 as const,
    product: 'flashcards-unlock-v1' as const,
    edition: 'lifetime' as const,
    keyId: 'desktop-key-gate',
    issuedAt: 1_760_000_000_000,
  };
  const provisional = encodeLicenseKey(payload, new Uint8Array(64));
  const msg = canonicalLicenseMessage(provisional.split('.')[1] ?? '');
  const sig = new Uint8Array(
    await webcrypto.subtle.sign('Ed25519', pair.privateKey, new Uint8Array(msg).buffer),
  );
  return { key: encodeLicenseKey(payload, sig), publicKeyHex };
}

describe('Tauri licence-key gate (VITE_STORE_LICENSE_KEYS)', () => {
  it('createTauriPlatform refuses licence keys by default, even with a public key', async () => {
    const { key, publicKeyHex } = await signedLicence();
    const platform = createTauriPlatform({
      deviceId: 'pc',
      sqlDb: memoryTauriDb(),
      isPersonalBuild: false,
      licensePublicKeyHex: publicKeyHex,
    });
    const purchase = await platform.getPurchase?.();
    const res = await purchase?.activateLicenseKey(key);
    expect(res?.valid).toBe(false);
    expect(res?.reason).toBe(DESKTOP_LICENSE_KEYS_OFF_REASON);
    expect(res?.entitlement.unlocked).toBe(false);
  });

  it('with licence keys allowed, createTauriPlatform passes the flag through so a desktop can activate', async () => {
    const { key, publicKeyHex } = await signedLicence();
    const platform = createTauriPlatform({
      deviceId: 'pc',
      sqlDb: memoryTauriDb(),
      isPersonalBuild: false,
      licensePublicKeyHex: publicKeyHex,
      allowLicenseKeys: true,
    });
    const purchase = await platform.getPurchase?.();
    const res = await purchase?.activateLicenseKey(key);
    expect(res?.reason).toBeUndefined();
    expect(res?.valid).toBe(true);
    expect(res?.entitlement).toMatchObject({ unlocked: true, source: 'license_key' });
  });

  it('a gated build still honours a key activated earlier on the same storage', async () => {
    const { key, publicKeyHex } = await signedLicence();
    const storage = new TauriSqliteStorage(memoryTauriDb());
    const open = new TauriDesktopLicensePurchase({
      storage,
      isPersonalBuild: false,
      publicKeyHex,
      allowLicenseKeys: true,
    });
    expect((await open.activateLicenseKey(key)).valid).toBe(true);

    const gated = new TauriDesktopLicensePurchase({
      storage,
      isPersonalBuild: false,
      publicKeyHex,
    });
    expect(await gated.isUnlocked()).toBe(true);
    expect((await gated.getEntitlement()).source).toBe('license_key');
  });
});
