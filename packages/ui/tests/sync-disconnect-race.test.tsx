// @vitest-environment happy-dom
import {
  createEmptyState,
  createEventFactory,
  createHlcState,
  SyncTransportError,
  type SyncStoreTransport,
} from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runSyncCycle, type SyncRunnerContext } from '../src/state/syncRunner.ts';
import type { SyncUiState } from '../src/state/useSyncController.ts';
import { useSyncState } from '../src/state/syncStateStore.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  whenSyncReady,
  type Mounted,
} from './helpers/app-harness.tsx';
import { teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('sync disconnect race & cycle watchdog', () => {
  it('unblocks syncNow after disconnecting a hung sync and ignores stale completion', async () => {
    let resolveFirstList: ((v: []) => void) | undefined;
    let listCalls = 0;

    const transport: SyncStoreTransport = {
      list: async () => {
        listCalls += 1;
        if (listCalls === 1) {
          return new Promise<[]>((resolve) => {
            resolveFirstList = resolve;
          });
        }
        return [];
      },
      read: async () => {
        throw new SyncTransportError('NOT_FOUND', 'missing');
      },
      write: async () => {},
    };

    const storage = createMemoryStorage();
    const platform = createTestPlatform(storage, {
      googleOAuthConfigured: true,
      createGoogleDriveTransport: async () => transport,
      getGoogleAuth: async () => ({
        isConfigured: () => true,
        isConnected: async () => true,
        getSession: async () => ({
          provider: 'google-native',
          accessToken: 'tok',
          expiresAt: Date.now() + 60_000,
        }),
        getValidAccessToken: async () => 'tok',
        signIn: async () => ({
          provider: 'google-native',
          accessToken: 'tok',
          expiresAt: Date.now() + 60_000,
        }),
        handleRedirectCallback: async () => null,
        signOut: async () => {},
      }),
    });

    let syncUi: SyncUiState | undefined;
    function Probe() {
      syncUi = useSyncState();
      return null;
    }

    mounted = await mountWithApp(<Probe />, { platform });
    await whenSyncReady(mounted);

    // Connect triggers the first sync, which hangs in transport.list
    const firstConnect = mounted.app().connectGoogleDrive();
    await vi.waitFor(async () => {
      await flush(1);
      expect(listCalls).toBe(1);
      expect(syncUi?.status).toBe('syncing');
    });

    // Disconnect while hung, then reconnect and sync again
    await mounted.app().disconnectSync();
    await flush(2);
    expect(syncUi?.provider).toBe('none');
    expect(syncUi?.status).toBe('disconnected');

    await mounted.app().connectGoogleDrive();
    await flush(3);
    expect(listCalls).toBeGreaterThanOrEqual(2);
    expect(syncUi?.provider).toBe('google_drive');
    expect(syncUi?.status).toBe('synced');

    // Now let the pre-disconnect hung transport resolve; it must not clobber the current state.
    resolveFirstList?.([]);
    await firstConnect;
    await flush(2);
    expect(syncUi?.provider).toBe('google_drive');
    expect(syncUi?.status).toBe('synced');
  });

  it('ends a hung runSyncCycle with a retryable NETWORK error when cycleTimeoutMs elapses', async () => {
    const storage = createMemoryStorage();
    const platform = createTestPlatform(storage, {
      createGoogleDriveTransport: async () => ({
        list: () => new Promise(() => {}),
        read: () => new Promise(() => {}),
        write: async () => {},
      }),
    });
    let lastStatus: string | undefined;
    let lastError: string | undefined;
    const hlc = createHlcState('dev-1', 0);
    const ctx: SyncRunnerContext = {
      platform,
      stateRef: { current: createEmptyState() },
      metaRef: { current: { deviceId: 'dev-1', seq: 0, hlc } },
      factoryRef: { current: createEventFactory('dev-1', 0, hlc) },
      configRef: { current: { provider: 'google_drive' } },
      cursorRef: { current: undefined },
      localFolderTransportRef: { current: null },
      workerRef: { current: null },
      workerHydratedRef: { current: false },
      workerTrackingLocalRef: { current: false },
      pendingWorkerLocalEventsRef: { current: [] },
      reviewsSinceSyncRef: { current: 0 },
      lastLocalSnapshotCountRef: { current: 0 },
      lastSyncCompletedAtRef: { current: 0 },
      collectionChoiceEpochRef: { current: 0 },
      syncEpochRef: { current: 1 },
      enqueuePersist: async (t) => t(),
      onStateMutated: () => {},
      onReplaceState: () => {},
      setSyncState: (update) => {
        const next =
          typeof update === 'function'
            ? update({
                provider: 'google_drive',
                status: 'syncing',
                isOnline: true,
                readOnly: false,
                pendingCount: 0,
                lastPulledCount: 0,
                lastPushedCount: 0,
              })
            : update;
        lastStatus = next.status;
        lastError = next.errorMessage;
      },
    };

    await runSyncCycle(ctx, 'google_drive', { syncEpoch: 1, cycleTimeoutMs: 25 });
    expect(lastStatus).toBe('error');
    expect(lastError).toMatch(/timed out/i);
  });
});
