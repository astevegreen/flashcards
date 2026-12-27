import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLazyWebServices } from '../src/lazy-services.ts';

type WebStorage = Parameters<typeof createLazyWebServices>[0]['storage'];

/** The entitlement a web build reports with nothing stored, and whether it warned about its key. */
async function boot(isPersonalBuild: boolean, licensePublicKeyHex?: string) {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const services = createLazyWebServices({
    slug: '',
    isDevMode: false,
    storage: { getKv: async () => undefined } as unknown as WebStorage,
    googleClientId: '',
    tokenHelperUrl: '',
    googleApiKey: '',
    dropboxAppKey: '',
    microsoftClientId: '',
    microsoftTenant: '',
    packCatalogUrl: '',
    isPersonalBuild,
    licensePublicKeyHex,
  });
  const entitlement = await (await services.getPurchase()).getEntitlement();
  return { edition: entitlement.edition, unlocked: entitlement.unlocked, warned: warn.mock.calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('which web builds are the demo', () => {
  it('a gated build with no licence key is the demo, and says nothing in the console', async () => {
    expect(await boot(false)).toEqual({ edition: 'web_demo', unlocked: false, warned: [] });
  });

  it('a gated build with a licence public key is the ordinary free tier', async () => {
    expect(await boot(false, 'ab'.repeat(32))).toEqual({
      edition: undefined,
      unlocked: false,
      warned: [],
    });
  });

  it('a malformed public key is a mistake, not the demo: it still warns', async () => {
    const build = await boot(false, 'not-a-key');
    expect(build.edition).toBeUndefined();
    expect(build.warned).toHaveLength(1);
  });

  it('a personal build is unlocked with no edition', async () => {
    expect(await boot(true)).toEqual({ edition: undefined, unlocked: true, warned: [] });
  });
});
