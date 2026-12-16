import { describe, expect, it, vi } from 'vitest';
import { LICENSE_KV_KEY } from '@flash/platform-web/purchase-license';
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
  const sqlDb = memoryTauriDb();
  const platform = createTauriPlatform({
    deviceId: 'pc',
    sqlDb,
    isPersonalBuild: false,
    licensePublicKeyHex: publicKeyHex,
    ...(allowLicenseKeys === undefined ? {} : { allowLicenseKeys }),
  });
  const purchase = await platform.getPurchase?.();
  const res = await purchase?.activateLicenseKey(key);
  const stored = await new TauriSqliteStorage(sqlDb).getKv(LICENSE_KV_KEY);
  return { res, stored, offMessage: purchase?.licenseKeysOffMessage };
}

describe('Tauri licence-key gate (VITE_STORE_LICENSE_KEYS)', () => {
  it.each([undefined, false])(
    'createTauriPlatform refuses licence keys when the flag is %s',
    async (flag) => {
      const { res, stored, offMessage } = await activate(flag);
      expect(res?.valid).toBe(false);
      expect(res?.reason).toBe(DESKTOP_LICENSE_KEYS_OFF_REASON);
      expect(offMessage).toBe(DESKTOP_LICENSE_KEYS_OFF_REASON);
      expect(DESKTOP_LICENSE_KEYS_OFF_REASON).toMatch(
        /unlocks through the store.*not with a licence key/,
      );
      expect(res?.entitlement.unlocked).toBe(false);
      expect(stored).toBeUndefined();
    },
  );

  it('createTauriPlatform passes allowLicenseKeys through so a desktop can activate', async () => {
    const { res, stored, offMessage } = await activate(true);
    expect(offMessage).toBeUndefined();
    expect(stored).toBeDefined();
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

  it('an ungated desktop build is unlocked, as the desktop edition', async () => {
    const platform = createTauriPlatform({ deviceId: 'pc', sqlDb: memoryTauriDb() });
    const entitlement = await (await platform.getPurchase?.())?.getEntitlement();
    expect(entitlement).toMatchObject({ unlocked: true, personalBuild: true, edition: 'desktop' });
  });

  it('warns about a missing public key only when licence keys are on', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const base = { storage: new TauriSqliteStorage(memoryTauriDb()), isPersonalBuild: false };
    new TauriDesktopLicensePurchase(base);
    expect(warn).not.toHaveBeenCalled();
    new TauriDesktopLicensePurchase({ ...base, allowLicenseKeys: true });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
