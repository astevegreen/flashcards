// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdateResult, AppUpdates } from '@flash/platform';
import rootPackage from '../../../package.json' with { type: 'json' };
import { UpdatesCard } from '../src/settings/UpdatesCard.tsx';
import { WHATS_NEW } from '../src/settings/whatsNew.ts';
import { flush, mountWithApp, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

const mount = async (updates: Omit<AppUpdates, 'version'>) => {
  mounted = await mountWithApp(<UpdatesCard updates={{ version: '0.1.0', ...updates }} />, {});
  return mounted;
};
const status = (m: Mounted) => byTestId(m, 'update-status')?.textContent;

describe('Settings › Version', () => {
  it.each([
    ['current', 'You have the newest version.'],
    ['offered', 'bottom of the screen'],
    ['managed', 'store or person you got it from'],
  ] as const)('says what a check found: %s', async (kind, text) => {
    const m = await mount({ check: () => Promise.resolve({ kind }) });
    expect(byTestId(m, 'app-version')?.textContent).toBe('0.1.0');
    await click(byTestId(m, 'update-check-btn'));
    await flush();
    expect(status(m)).toContain(text);
  });

  it('never calls a failed check up to date, and lets you try again', async () => {
    const check = vi.fn<() => Promise<AppUpdateResult>>().mockRejectedValue(new Error('offline'));
    const m = await mount({ check });
    await click(byTestId(m, 'update-check-btn'));
    await flush();
    expect(status(m)).toContain('Could not check');
    await click(byTestId(m, 'update-check-btn'));
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('offers a restart once a newer version is ready', async () => {
    const restart = vi.fn(() => new Promise<void>(() => undefined));
    const m = await mount({ check: () => Promise.resolve({ kind: 'ready', restart }) });
    await click(byTestId(m, 'update-check-btn'));
    await flush();
    expect(byTestId(m, 'update-check-btn')).toBeNull();
    await click(byTestId(m, 'update-restart-btn'));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(status(m)).toContain('Saving your work');
    expect(byTestId(m, 'update-restart-btn')).toBeNull();
  });

  it('says so when unsaved changes stop the restart, and keeps the button', async () => {
    const restart = () => Promise.reject(new Error('disk full'));
    const m = await mount({ check: () => Promise.resolve({ kind: 'ready', restart }) });
    await click(byTestId(m, 'update-check-btn'));
    await flush();
    await click(byTestId(m, 'update-restart-btn'));
    await flush();
    expect(status(m)).toContain('not saved yet');
    expect(byTestId(m, 'update-restart-btn')).not.toBeNull();
  });

  it('opens the store page on a phone, and never offers to install anything itself', async () => {
    const url = 'https://play.google.com/store/apps/details?id=x';
    const m = await mount({ store: { name: 'Google Play', url } });
    expect(byTestId(m, 'update-store-link')?.getAttribute('href')).toBe(url);
    expect(byTestId(m, 'update-check-btn')).toBeNull();
  });

  it('names the store without a link while the app has no page there', async () => {
    const m = await mount({ store: { name: 'the App Store' } });
    expect(byTestId(m, 'update-store-link')).toBeNull();
    expect(m.container.textContent).toContain('New versions come from the App Store.');
  });

  it('has a What’s new entry for the version being released', () => {
    expect(WHATS_NEW[0]?.version).toBe(rootPackage.version);
  });
});
