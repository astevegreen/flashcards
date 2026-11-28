import { describe, expect, it } from 'vitest';
import type { PlatformServices } from '@flash/platform';
import { tauriPlatformOptions } from '../src/native/platform-options.ts';
import { memoryTauriDb } from './support/memory-tauri-db.ts';

const base = { base: {} as PlatformServices, isPersonalBuild: false };
const deps = { sqlDb: memoryTauriDb() };

describe('tauriPlatformOptions: the boot config reaches createTauriPlatform', () => {
  it.each([
    ['true', true, true],
    ['unset', undefined, false],
    ['false', false, false],
  ])('allowLicenseKeys %s gives %s', (_label, flag, expected) => {
    const options = tauriPlatformOptions(
      {
        ...base,
        licensePublicKeyHex: 'ab'.repeat(32),
        ...(flag === undefined ? {} : { allowLicenseKeys: flag }),
      },
      deps,
    );
    expect(options.allowLicenseKeys).toBe(expected);
    expect(options.licensePublicKeyHex).toBe('ab'.repeat(32));
    expect(options.isPersonalBuild).toBe(false);
  });
});
