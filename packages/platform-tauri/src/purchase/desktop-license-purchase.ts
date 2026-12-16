import {
  WebLicensePurchase,
  type WebLicensePurchaseOptions,
} from '@flash/platform-web/purchase-license';
import type { EntitlementState, LicenseVerifyResult } from '@flash/platform';

export interface TauriDesktopLicenseOptions extends WebLicensePurchaseOptions {
  /**
   * Lets a licence key unlock this build. Off by default, as on the Capacitor shells: store builds
   * (Mac App Store, Microsoft Store) are in-app purchase only, so it is the owner's call.
   * `apps/web` turns it on with `VITE_STORE_LICENSE_KEYS=true`.
   */
  allowLicenseKeys?: boolean;
}

/** Why a desktop build refuses licence keys while `allowLicenseKeys` is off (the default). */
export const DESKTOP_LICENSE_KEYS_OFF_REASON =
  'This build unlocks through the store you installed it from, not with a licence key.';

/**
 * Offline Ed25519 desktop license key verifier for Tauri builds (§12.1, §15 Phase 8).
 */
export class TauriDesktopLicensePurchase extends WebLicensePurchase {
  private readonly allowLicenseKeys: boolean;
  readonly licenseKeysOffMessage?: string;

  constructor(options: TauriDesktopLicenseOptions) {
    // Only a build that offers licence keys needs the key; a keys-off build stays quiet (as Capacitor).
    super({
      ...options,
      warnOnMissingKey: options.allowLicenseKeys === true,
      edition: 'desktop',
    });
    this.allowLicenseKeys = options.allowLicenseKeys ?? false;
    if (!this.allowLicenseKeys) this.licenseKeysOffMessage = DESKTOP_LICENSE_KEYS_OFF_REASON;
  }

  override async activateLicenseKey(
    rawKey: string,
  ): Promise<LicenseVerifyResult & { entitlement: EntitlementState }> {
    if (!this.allowLicenseKeys) {
      return {
        valid: false,
        reason: DESKTOP_LICENSE_KEYS_OFF_REASON,
        entitlement: await this.getEntitlement(),
      };
    }
    return super.activateLicenseKey(rawKey);
  }
}
