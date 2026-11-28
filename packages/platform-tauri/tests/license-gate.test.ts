import { describe, expect, it } from 'vitest';
import {
  createTauriPlatform,
  DESKTOP_LICENSE_KEYS_OFF_REASON,
  TauriDesktopLicensePurchase,
  TauriSqliteStorage,
} from '../src/index.ts';
import { memoryTauriDb } from './support/memory-tauri-db.ts';
import { signedLicence } from './support/signed-licence.ts';

async function activate(allowLicenseKeys: boolean | undefined) {
  const { key, publicKeyHex } = await signedLicence();
  const platform = createTauriPlatform({
    deviceId: 'pc',
    sqlDb: memoryTauriDb(),
    isPersonalBuild: false,
    licensePublicKeyHex: publicKeyHex,
    ...(allowLicenseKeys === undefined ? {} : { allowLicenseKeys }),
  });
  const purchase = await platform.getPurchase?.();
  return purchase?.activateLicenseKey(key);
}

describe('Tauri licence-key gate (VITE_STORE_LICENSE_KEYS)', () => {
  it.each([undefined, false])(
    'createTauriPlatform refuses licence keys when the flag is %s',
    async (flag) => {
      const res = await activate(flag);
      expect(res?.valid).toBe(false);
      expect(res?.reason).toBe(DESKTOP_LICENSE_KEYS_OFF_REASON);
      expect(res?.entitlement.unlocked).toBe(false);
    },
  );

  it('createTauriPlatform passes allowLicenseKeys through so a desktop can activate', async () => {
    const res = await activate(true);
    expect(res?.reason).toBeUndefined();
    expect(res?.valid).toBe(true);
    expect(res?.entitlement).toMatchObject({ unlocked: true, source: 'license_key' });
  });

  it('a gated build still honours a key activated earlier on the same storage', async () => {
    const { key, publicKeyHex } = await signedLicence();
    const storage = new TauriSqliteStorage(memoryTauriDb());
    const base = { storage, isPersonalBuild: false, publicKeyHex };
    const open = new TauriDesktopLicensePurchase({ ...base, allowLicenseKeys: true });
    expect((await open.activateLicenseKey(key)).valid).toBe(true);

    const gated = new TauriDesktopLicensePurchase(base);
    expect(await gated.isUnlocked()).toBe(true);
    expect((await gated.getEntitlement()).source).toBe('license_key');
  });
});
