import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformServices } from '@flash/platform';

const seen = vi.hoisted(() => ({ capacitor: [] as unknown[], tauri: [] as unknown[] }));

vi.mock('@flash/platform-capacitor/native', () => ({
  bootCapacitorPlatform: vi.fn(async (config: unknown) => {
    seen.capacitor.push(config);
    return {} as PlatformServices;
  }),
}));
vi.mock('@flash/platform-tauri/native', () => ({
  bootTauriPlatform: vi.fn(async (config: unknown) => {
    seen.tauri.push(config);
    return {} as PlatformServices;
  }),
}));

const { bootNativePlatform } = await import('../src/native-boot.ts');

const settings = {
  googleClientId: '',
  googleApiKey: '',
  isPersonalBuild: false,
  licensePublicKeyHex: 'ab'.repeat(32),
  microsoftClientId: '',
  microsoftTenant: '',
  dropboxAppKey: '',
  packCatalogUrl: '',
  starterCatalogUrl: '',
};

afterEach(() => {
  vi.unstubAllEnvs();
  seen.capacitor.length = 0;
  seen.tauri.length = 0;
});

describe('native boot licence wiring (S12)', () => {
  it.each([
    ['unset (the default)', undefined, false],
    ['true', 'true', true],
    ['any other value', 'yes', false],
  ])(
    'VITE_STORE_LICENSE_KEYS %s: both shells get the key; value %s',
    async (_label, value, allowed) => {
      if (value !== undefined) vi.stubEnv('VITE_STORE_LICENSE_KEYS', value);
      await bootNativePlatform('capacitor', {} as PlatformServices, settings);
      await bootNativePlatform('tauri', {} as PlatformServices, settings);
      const expected = { licensePublicKeyHex: 'ab'.repeat(32), allowLicenseKeys: allowed };
      expect(seen.capacitor[0]).toMatchObject(expected);
      expect(seen.tauri[0]).toMatchObject(expected);
    },
  );
});
