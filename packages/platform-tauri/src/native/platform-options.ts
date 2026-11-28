import type { CreateTauriPlatformOptions } from '../index.ts';
import type { TauriBootConfig } from './boot.ts';

/** The services `bootTauriPlatform` builds at run time and hands to `createTauriPlatform`. */
export type TauriPlatformDeps = Pick<
  CreateTauriPlatformOptions,
  'sqlDb' | 'fsBridge' | 'files' | 'oauthPlugin' | 'pickerLauncher' | 'secureStorageWarning'
> &
  Partial<CreateTauriPlatformOptions>;

/**
 * Turns the boot config (plus the services built at launch) into `createTauriPlatform` options.
 * Pure, so the config hand-off (licence key and its `allowLicenseKeys` gate included) is testable
 * without Tauri.
 */
export function tauriPlatformOptions(
  config: TauriBootConfig,
  deps: TauriPlatformDeps,
): CreateTauriPlatformOptions {
  const { oauthPlugin, secureStorageWarning, ...rest } = deps;
  return {
    deviceId: 'tauri-desktop',
    deviceLabel: 'Desktop App',
    ...rest,
    ...(oauthPlugin ? { oauthPlugin } : {}),
    ...(config.googleDesktopClientId ? { googleClientId: config.googleDesktopClientId } : {}),
    ...(config.pickerPageUrl ? { pickerPageUrl: config.pickerPageUrl } : {}),
    ...(config.googleApiKey ? { googleApiKey: config.googleApiKey } : {}),
    isPersonalBuild: config.isPersonalBuild,
    ...(config.licensePublicKeyHex ? { licensePublicKeyHex: config.licensePublicKeyHex } : {}),
    allowLicenseKeys: config.allowLicenseKeys === true,
    ...(config.packCatalogUrl ? { packCatalogUrl: config.packCatalogUrl } : {}),
    ...(config.starterCatalogUrl ? { starterCatalogUrl: config.starterCatalogUrl } : {}),
    // Only relevant when Google sign-in is configured at all.
    ...(oauthPlugin && secureStorageWarning ? { secureStorageWarning } : {}),
  };
}
