// @vitest-environment happy-dom
// The value line on each Settings row: the text for every state, and that it follows a change.
import { BUILTIN_NOTE_TYPE_IDS, createEventFactory, createHlcState } from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveReminderConfig } from '../src/reminders/reminderConfig.ts';
import { SettingsScreen } from '../src/screens/SettingsScreen.tsx';
import {
  appearanceValue,
  backupValue,
  languagesValue,
  studyValue,
  syncValue,
  timeAgo,
  voiceLabel,
} from '../src/settings/sectionValues.ts';
import { createSyncStateStore, SyncStateContext } from '../src/state/syncStateStore.ts';
import type { SyncUiState } from '../src/state/useSyncController.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click } from './helpers/mounted-dom.ts';
import { openSections, settingsTestSetup, settle } from './helpers/settings-sections.ts';

const NOW = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('timeAgo', () => {
  it.each([
    [-5 * MINUTE, 'just now'], // the clock was set back
    [59_999, 'just now'],
    [MINUTE, '1 min ago'],
    [HOUR - 1, '59 min ago'],
    [HOUR, '1 hour ago'],
    [DAY - 1, '23 hours ago'],
    [DAY, '1 day ago'],
    [29 * DAY, '29 days ago'],
  ])('%d ms reads %s', (elapsed, text) => {
    expect(timeAgo(NOW - elapsed, NOW)).toBe(text);
  });

  it('gives the date after a month', () => {
    const then = NOW - 40 * DAY;
    expect(timeAgo(then, NOW)).toBe(`on ${new Date(then).toLocaleDateString()}`);
  });
});

describe('value lines', () => {
  it('Study: buttons, order and reminder, which is left out until it is read', () => {
    const at = { hour: 19, minute: 5 };
    expect(studyValue('3', 'deck', { enabled: false, ...at })).toBe(
      '3 rating buttons · Deck order · Reminder off',
    );
    expect(studyValue('4', 'random', { enabled: true, ...at })).toBe(
      '4 rating buttons · Random order · Reminder 19:05',
    );
    expect(studyValue('2', 'deck', undefined)).toBe('2 rating buttons · Deck order');
  });

  it('Appearance: preset and custom themes by name', () => {
    const colors = { bg: '#000000', surface: '#000000', fg: '#ffffff', accent: '#ffffff' };
    expect(appearanceValue('system', [], 'm')).toBe('System · Medium text');
    expect(appearanceValue('mine', [{ id: 'mine', name: 'Night bus', colors }], 'xl')).toBe(
      'Night bus · Extra large text',
    );
  });

  it('Languages: a cloud voice counts only once its key is saved', () => {
    expect(voiceLabel({ provider: 'google' }, true)).toBe('Device voice');
    expect(voiceLabel({ provider: 'google', apiKey: 'k' }, true)).toBe('Google voice');
    expect(voiceLabel({ provider: 'azure', apiKey: 'k', azureRegion: 'eastus' }, true)).toBe(
      'Azure voice',
    );
    expect(voiceLabel({ provider: 'none' }, false)).toBe('No device voice');
    expect(voiceLabel({ provider: 'none' }, undefined)).toBeUndefined();
    expect(voiceLabel(undefined, true)).toBeUndefined();
    expect(languagesValue(['Korean', 'Japanese'], 'Device voice')).toBe(
      'Korean, Japanese · Device voice',
    );
    expect(languagesValue([], undefined)).toBe('No languages chosen');
  });

  it('Your data: the last saved file, or that there is none', () => {
    expect(backupValue(NOW - 3 * DAY, NOW)).toBe('Last backup file 3 days ago');
    expect(backupValue(undefined, NOW)).toBe('No backup file saved yet');
  });
});

const neverSynced: SyncUiState = {
  provider: 'google_drive',
  status: 'synced',
  isOnline: true,
  readOnly: false,
  pendingCount: 0,
  lastPulledCount: 0,
  lastPushedCount: 0,
};
const drive: SyncUiState = { ...neverSynced, lastSyncedAt: NOW - 5 * MINUTE };

describe('Sync & devices', () => {
  it.each<[string, SyncUiState]>([
    ['Google Drive · Synced 5 min ago', drive],
    ['Google Drive · Synced 5 min ago', { ...drive, status: 'syncing' }],
    ['Google Drive · Syncing…', { ...neverSynced, status: 'syncing' }],
    ['Google Drive · Not synced yet', { ...neverSynced, status: 'idle' }],
    ['Google Drive · Offline', { ...drive, status: 'offline' }],
    ['Not connected', { ...neverSynced, provider: 'none', status: 'disconnected' }],
    ['Dev channel · Synced 5 min ago', { ...drive, provider: 'dev_channel' }],
  ])('%s', (text, sync) => {
    expect(syncValue(sync, false, NOW)).toEqual({ text });
  });

  it.each<[string, SyncUiState]>([
    ['Google Drive · Reconnect needed', { ...drive, status: 'reconnect_required' }],
    ['Google Drive · Sync problem', { ...drive, status: 'error' }],
    ['Google Drive · Sync problem', { ...drive, errorMessage: 'Drive is full.' }],
    [
      'Google Drive · Update the app to sync',
      { ...drive, status: 'upgrade_required', readOnly: true },
    ],
    // Read-only for another reason: the account holds a different collection.
    [
      'Google Drive · Sync problem',
      { ...drive, status: 'error', readOnly: true, errorMessage: 'A different collection.' },
    ],
    ['Google Drive · Reconnect needed', { ...drive, status: 'reconnect_required', readOnly: true }],
    [
      'Google Drive · Choose a collection',
      { ...drive, collectionChoice: { expectedCollectionId: 'a', remoteCollectionId: 'b' } },
    ],
    ['Finish adding this device', { ...neverSynced, provider: 'none', status: 'disconnected' }],
  ])('stands out: %s', (text, sync) => {
    expect(syncValue(sync, true, NOW)).toEqual({ text, attention: true });
  });
});

describe('Settings rows', () => {
  const t = settingsTestSetup();
  afterEach(() => vi.unstubAllGlobals());
  const value = (m: Mounted, id: string) => byTestId(m, `settings-value-${id}`)?.textContent;

  it('follow a change made inside their section', async () => {
    const storage = createMemoryStorage();
    t.mounted = await mountWithApp(<SettingsScreen />, { platform: createTestPlatform(storage) });
    const m = t.mounted;
    await settle(() =>
      expect(value(m, 'study')).toBe('3 rating buttons · Deck order · Reminder off'),
    );
    expect(value(m, 'appearance')).toBe('System · Medium text');
    expect(value(m, 'sync')).toBe('Not connected');
    expect(value(m, 'advanced')).toBe('All off');

    await act(() => saveReminderConfig(storage, { enabled: true, hour: 8, minute: 30 }));
    expect(value(m, 'study')).toContain('Reminder 08:30');
    await click(byTestId(m, 'card-text-size-l'));
    await settle(() => expect(value(m, 'appearance')).toBe('System · Large text'));
    await click(byTestId(m, 'theme-celadon'));
    await settle(() => expect(value(m, 'appearance')).toBe('Celadon · Large text'));
    await click(byTestId(m, 'advanced-features-switch'));
    expect(value(m, 'advanced')).toBe('Advanced features on');
    await click(byTestId(m, 'language-toggle-ja'));
    await settle(() => expect(value(m, 'languages')).toContain('Japanese'));
  });

  it('keep a sync problem on show once its section is closed', async () => {
    const store = createSyncStateStore({ ...drive, status: 'reconnect_required' });
    t.mounted = await mountWithApp(
      <SyncStateContext.Provider value={store}>
        <SettingsScreen />
      </SyncStateContext.Provider>,
    );
    const m = t.mounted;
    expect(openSections(m)).toEqual(['sync']);
    await click(byTestId(m, 'settings-toggle-sync'));
    expect(openSections(m)).toEqual([]);
    expect(value(m, 'sync')).toBe('Google Drive · Reconnect needed');
    expect(byTestId(m, 'settings-value-sync')?.querySelector('.font-semibold')).not.toBeNull();
    await act(async () => store.set({ ...neverSynced, lastSyncedAt: Date.now() }));
    expect(value(m, 'sync')).toBe('Google Drive · Synced just now');
    expect(byTestId(m, 'settings-value-sync')?.querySelector('.font-semibold')).toBeNull();
  });

  it('show the app version, and the reminder off again after a device reset', async () => {
    vi.stubGlobal('confirm', () => true);
    const storage = createMemoryStorage();
    Object.assign(storage, { clearAll: async () => storage.kv.clear() });
    await saveReminderConfig(storage, { enabled: true, hour: 8, minute: 30 });
    t.mounted = await mountWithApp(<SettingsScreen />, {
      platform: createTestPlatform(storage, { appUpdates: { version: '1.2.3' } }),
    });
    const m = t.mounted;
    expect(value(m, 'about')).toBe('Version 1.2.3');
    await settle(() => expect(value(m, 'study')).toContain('Reminder 08:30'));
    await click(byTestId(m, 'about-legal-toggle'));
    const reset = [...m.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Reset Local Device Data',
    );
    await click(reset ?? null);
    await settle(() => expect(value(m, 'study')).toContain('Reminder off'));
  });

  it('name a language that has decks but no tick box', async () => {
    const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', 1_000));
    const deck = factory.create(
      'DeckCreated',
      {
        deck_id: '00000000-0000-4000-8000-000000000001',
        name: 'French',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'fr',
        created_at: 1_000,
      },
      1_000,
    );
    t.mounted = await mountWithApp(<SettingsScreen />, { initialEvents: [deck] });
    const m = t.mounted;
    await settle(() => expect(value(m, 'languages')).toContain('French'));
  });
});
