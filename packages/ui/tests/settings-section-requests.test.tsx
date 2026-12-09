// @vitest-environment happy-dom
// The buttons outside Settings that send you to one Settings section: the sidebar sync badge and
// the shell banners. Each must land on its section, open.
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, type NavTab } from '../src/layout/AppShell.tsx';
import { SettingsScreen } from '../src/screens/SettingsScreen.tsx';
import { SETTINGS_SECTIONS } from '../src/settings/sectionRequest.ts';
import { SECURE_KEYS_LOST_KV_KEY } from '../src/state/secureKeysNotice.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
  sessionStorage.clear();
});

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 4_000, interval: 20 },
  );

function Host() {
  const [tab, setTab] = useState<NavTab>('study');
  return (
    <AppShell activeTab={tab} onSelectTab={setTab}>
      {tab === 'settings' ? <SettingsScreen /> : <p>elsewhere</p>}
    </AppShell>
  );
}

const openSections = (m: Mounted) =>
  SETTINGS_SECTIONS.map((s) => s.id).filter(
    (id) => m.container.querySelector<HTMLElement>(`#settings-${id}-body`)?.hidden === false,
  );

const buttonNamed = (m: Mounted, name: string) =>
  [...m.container.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);

describe('buttons that open one Settings section', () => {
  it('the sync badge with no sync set up opens Sync & devices', async () => {
    mounted = await mountWithApp(<Host />, {});
    const m = mounted;
    const badge = await vi.waitFor(() => {
      const el = byTestId(m, 'sidebar-sync-badge');
      expect(el).not.toBeNull();
      return el;
    });
    expect(badge?.getAttribute('title')).toBe('Configure sync in Settings');
    await click(badge);
    await settle(() => expect(byTestId(m, 'settings-toggle-sync')).not.toBeNull());
    expect(openSections(m)).toEqual(['study', 'sync']);
  });

  it('"Sign in again" on the lost-keys notice opens Sync & devices', async () => {
    const storage = createMemoryStorage();
    storage.kv.set(SECURE_KEYS_LOST_KV_KEY, true);
    mounted = await mountWithApp(<Host />, { platform: createTestPlatform(storage) });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'secure-keys-lost-notice')).not.toBeNull());
    await click(buttonNamed(m, 'Sign in again') as Element);
    await settle(() => expect(byTestId(m, 'settings-toggle-sync')).not.toBeNull());
    expect(openSections(m)).toEqual(['study', 'sync']);
  });

  it('"Export Backup" on the backup reminder opens Your data', async () => {
    mounted = await mountWithApp(<Host />, { initialEvents: sampleEvents() });
    const m = mounted;
    // The last backup was eight days ago.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await act(async () => m.app().markBackupCompleted());
    vi.useRealTimers();
    await settle(() => expect(buttonNamed(m, 'Export Backup')).toBeTruthy());
    await click(buttonNamed(m, 'Export Backup') as Element);
    await settle(() => expect(byTestId(m, 'settings-toggle-data')).not.toBeNull());
    expect(openSections(m)).toEqual(['study', 'data']);
  });
});
