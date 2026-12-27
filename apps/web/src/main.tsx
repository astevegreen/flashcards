import {
  applyEvents,
  applyEventsWithDiff,
  compactAppliedEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  uuidv7,
  type CollectionState,
} from '@flash/core';
import type { AppUpdates, PlatformServices } from '@flash/platform';
import { createWebPlatform, resolveDeviceFromUrl } from '@flash/platform-web';
import { FlashcardsApp } from '@flash/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { holdWriter, usableLocks } from './writer-lock.ts';

// Public OAuth Web Client ID & stateless token-helper Worker URL (never secret)
const DEFAULT_GOOGLE_CLIENT_ID =
  '932735219487-p20rc5hu0gegb2bh43q8phe8lgi957v3.apps.googleusercontent.com';
const DEFAULT_TOKEN_HELPER_URL = 'https://flashcards-token-helper.yodc.workers.dev';

/**
 * Overrides for tests (S1). The Vite dev server reads them from the URL. The e2e build
 * (`pnpm build:e2e`, Vite mode `e2e`) reads them only from `window.__FLASH_TEST_QUERY__` (same
 * `a=1&b=2` form), which a Playwright init script sets. A release build reads none: the branch is
 * dead code there and the minifier drops it, so neither a crafted link nor a page global can swap
 * the licence key, the licence gate, the starter catalogue or an OAuth client.
 */
function testOverrides(): URLSearchParams {
  if (import.meta.env.DEV) return new URLSearchParams(window.location.search);
  if (import.meta.env.MODE !== 'e2e') return new URLSearchParams();
  const query = (window as unknown as { __FLASH_TEST_QUERY__?: unknown }).__FLASH_TEST_QUERY__;
  return new URLSearchParams(typeof query === 'string' ? query : '');
}

/**
 * A `VITE_*` build setting, trimmed ('' when unset). One lookup site, so the build inlines Vite's
 * env object once rather than once per setting (§8: it pays for the root error hook below).
 */
function fromEnv(key: string): string {
  return (import.meta.env as Partial<Record<string, string>>)[key]?.trim() ?? '';
}

type NativeRuntime = 'capacitor' | 'tauri' | null;

/** Detects the native shell without importing any native SDK into the initial chunk. */
function detectNativeRuntime(): NativeRuntime {
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    __TAURI_INTERNALS__?: unknown;
  };
  if (w.Capacitor?.isNativePlatform?.()) return 'capacitor';
  if (w.__TAURI_INTERNALS__ !== undefined) return 'tauri';
  return null;
}

/** The running version, and how this copy updates: a phone's store, or a check (its own chunk). */
function appUpdatesFor(runtime: NativeRuntime): AppUpdates {
  const version = import.meta.env['VITE_APP_VERSION'] as string;
  if (runtime !== 'capacitor') {
    return {
      version,
      check: async (whenSaved) => {
        const updates = await import('./app-update.ts').catch(async (error: unknown) => {
          // Online, yet this build's own chunk is gone: a newer build has already replaced it.
          if (!(await fetch('/', { cache: 'no-store' })).ok) throw error;
          return null;
        });
        if (!updates)
          return { kind: 'ready', restart: () => whenSaved().then(() => location.reload()) };
        return runtime === 'tauri'
          ? updates.checkDesktopUpdate(whenSaved)
          : updates.checkWebUpdate(whenSaved);
      },
    };
  }
  const { Capacitor } = window as unknown as { Capacitor?: { getPlatform?: () => string } };
  // The App Store page has no address until the app is registered there.
  if (Capacitor?.getPlatform?.() === 'ios') return { version, store: { name: 'the App Store' } };
  const url = 'https://play.google.com/store/apps/details?id=app.flashcards.localfirst';
  return { version, store: { name: 'Google Play', url } };
}

/** Boot has finished: the app exposed its persist queue, or boot failed (`WriterSetup.booted`). */
let markBooted: () => void = () => undefined;
const booted = new Promise<void>((r) => {
  markBooted = r;
});

/**
 * A boot phase mark (`boot:<phase>`), for the dev console summary below and for timing tests that
 * read `performance.getEntriesByType('mark')`. Dev builds only: a production build drops the marks
 * and their calls (§8 budget), except the browser bench's build (`VITE_BOOT_BENCH=1`,
 * `scripts/bench-browser.mjs`), which keeps them.
 */
const bootBench = import.meta.env.VITE_BOOT_BENCH === '1';
const mark =
  import.meta.env.DEV || bootBench
    ? (phase: string) => performance.mark(`boot:${phase}`)
    : undefined;

async function boot(): Promise<void> {
  mark?.('start');
  // A returning launch (a snapshot is stored) always needs these two chunks: fetch them now,
  // beside the native boot, the writer lock and the storage reads, not after them. A first launch
  // leaves them unused (or uses the second for its first snapshot); they are a few KB.
  const coldStartChunks = Promise.all([
    import('./cold-start-replay.ts'),
    import('@flash/core/snapshot'),
  ]);
  coldStartChunks.catch(() => undefined); // Awaited, so reported, only where boot needs them.
  const resolved = resolveDeviceFromUrl();
  const isDevMode = import.meta.env.DEV || Boolean(resolved.slug);
  const googleClientId = fromEnv('VITE_GOOGLE_CLIENT_ID') || DEFAULT_GOOGLE_CLIENT_ID;
  const tokenHelperUrl = fromEnv('VITE_TOKEN_HELPER_URL') || DEFAULT_TOKEN_HELPER_URL;
  const googleApiKey = fromEnv('VITE_GOOGLE_API_KEY');
  const searchParams = new URLSearchParams(window.location.search);
  const overrides = testOverrides();
  const dropboxAppKey = overrides.get('dropboxAppKey')?.trim() || fromEnv('VITE_DROPBOX_APP_KEY');
  // OneDrive (Microsoft Entra) client ID, from the build env (or a test override, see above), so
  // a crafted link cannot send users to the consent screen of another Entra app.
  const microsoftClientId = overrides.get('msClientId')?.trim() || fromEnv('VITE_MS_CLIENT_ID');
  const microsoftTenant = fromEnv('VITE_MS_TENANT');
  const envPackCatalogUrl = fromEnv('VITE_PACK_CATALOG_URL');
  const envStarterCatalogUrl = fromEnv('VITE_STARTER_CATALOG_URL');
  const starterCatalogUrl = overrides.get('starterCatalog')?.trim() || envStarterCatalogUrl;
  const enableLicenseGate =
    fromEnv('VITE_ENABLE_LICENSE_GATE') === 'true' || overrides.get('licenseGate') === '1';
  const licensePublicKeyHex =
    overrides.get('licensePubKey')?.trim() || fromEnv('VITE_LICENSE_PUBLIC_KEY');

  const webPlatform = createWebPlatform({
    isDevMode,
    googleClientId,
    tokenHelperUrl,
    googleApiKey,
    // Unset settings pass as '', which createWebPlatform treats like a missing one.
    dropboxAppKey,
    microsoftClientId,
    microsoftTenant,
    packCatalogUrl: envPackCatalogUrl,
    starterCatalogUrl,
    isPersonalBuild: !enableLicenseGate,
    licensePublicKeyHex,
    // A reload restarts a schema upgrade, so the splash's late line (index.html) says to wait.
    onStorageUpgrade: () => {
      const late = document.getElementById('boot-late');
      if (late) late.textContent = 'Updating your cards. Keep this page open.';
    },
  });

  // Native shells (Capacitor / Tauri) run this identical bundle; swap in native services lazily (§10.1).
  const nativeRuntime = detectNativeRuntime();
  if ('serviceWorker' in navigator) {
    if (nativeRuntime !== null) {
      // Unregister any leftover SW from older native builds so WebView updates take effect cleanly.
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => undefined);
    } else if (!import.meta.env.DEV) {
      const registerSw = () => {
        void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
      };
      if (document.readyState === 'complete') registerSw();
      else window.addEventListener('load', registerSw, { once: true });
    }
  }
  const platform: PlatformServices = nativeRuntime
    ? await (
        await import('./native-boot.ts')
      ).bootNativePlatform(nativeRuntime, webPlatform, {
        googleClientId,
        googleApiKey,
        isPersonalBuild: !enableLicenseGate,
        licensePublicKeyHex,
        microsoftClientId,
        microsoftTenant,
        dropboxAppKey,
        packCatalogUrl: envPackCatalogUrl,
        starterCatalogUrl,
      })
    : webPlatform;
  Object.assign(platform, { appUpdates: appUpdatesFor(nativeRuntime) });
  mark?.('platform');

  // An app render that throws with no error boundary to catch it unmounts the app before its
  // effects run, so `exposeWhenSaved` never comes: boot has finished then too (a waiting tab takes
  // over at once, not by a steal after 120 s). Only once the app is rendered: the waiting screen
  // shares this root, and a crash there comes before boot has read or written anything. The error
  // is still reported, as React does by default.
  let appRendered = false;
  // index.html always has #root. Without it `createRoot` throws, and boot fails as below.
  const root = createRoot(document.getElementById('root') as HTMLElement, {
    onUncaughtError: (error) => {
      if (appRendered) markBooted();
      reportError(error);
    },
  });
  // One writer per browser profile, before anything reads or writes storage. Native shells are
  // single-window, and browsers without Web Locks write as before.
  const locks = usableLocks(navigator);
  const { storage } = platform;
  // The browser bench seeds its collection through the app's own storage (`pnpm bench:browser`).
  if (bootBench) Object.assign(window, { __flashBenchStorage: storage });
  const dbName = storage.dbName;
  let saved: (() => Promise<void>) | undefined;
  if (nativeRuntime === null && locks && dbName) {
    // The screen and the handoff are one lazy chunk; storage is read only after this, so a tab
    // that takes over boots from the latest stored state.
    const load = () => import('./other-tab.tsx');
    await holdWriter({
      locks,
      name: dbName,
      storage,
      win: window,
      load,
      render: (node) => root.render(node),
      whenSaved: async () => saved?.(),
      booted,
    });
  }

  mark?.('lock');

  // The reads boot needs, in one round: none depends on another, and nothing below writes what
  // another reads (the OAuth step writes only the sync config, cursor and meta it is handed).
  let initialOAuthError: string | undefined;
  let [syncConfig, syncCursor, meta, localSnapshot] = await Promise.all([
    storage.getSyncConfig(),
    storage.getSyncCursor(),
    storage.getDeviceMeta(),
    // One that is there but unreadable (`LocalSnapshotUnreadableError`, told by name so its class
    // stays out of this chunk) boots as none, and the plan below checks the log for the history it
    // held (CS-02).
    storage.getLocalSnapshot().catch((err: unknown) => {
      if ((err as Error | null)?.name !== 'LocalSnapshotUnreadableError') throw err;
      return undefined;
    }),
  ]);
  mark?.('reads');
  if (!meta) {
    // Real production installs must each receive a unique persistent device ID (§4.2 single-writer invariant).
    // Only `?device=<slug>` dev/test sessions use deterministic slug IDs (`device-a`, `device-b`).
    const uniqueDeviceId = platform.hasDeviceSlug
      ? platform.deviceId
      : `web-${uuidv7().slice(0, 12)}`;
    meta = {
      deviceId: uniqueDeviceId,
      seq: 0,
      hlc: createHlcState(uniqueDeviceId, 0),
    };
    await storage.setDeviceMeta(meta);
  }
  // Events are stored before the meta that counts them; a session killed in between left the meta
  // behind, and its next events would reuse those seq numbers (D11). Normally finds nothing.
  const ownTail = await storage.getDeviceEventsAfterSeq(meta.deviceId, meta.seq);
  if (ownTail.length > 0) {
    const { advanceClockPastOwnEvents } = await import('@flash/core/sync');
    meta = { ...meta, ...advanceClockPastOwnEvents(meta, ownTail) };
    await storage.setDeviceMeta(meta);
  }

  if (nativeRuntime === null && (searchParams.has('code') || searchParams.has('error'))) {
    try {
      const { completeOAuthRedirect } = await import('./oauth-boot.ts');
      ({ syncConfig, syncCursor, meta, initialOAuthError } = await completeOAuthRedirect(platform, {
        syncConfig,
        syncCursor,
        meta,
      }));
    } catch (err) {
      // The sign-in chunk failed to load (offline, stale deploy): shown like a failed sign-in.
      initialOAuthError = err instanceof Error ? err.message : String(err);
    }
  }

  // Fast cold-start hydration: the local snapshot + only incremental delta events when available.
  // An old-format snapshot is replaced by a log replay when the log covers it, or kept and saved
  // again in the current format below; a newer build's is never hydrated. A log that lacks
  // history the snapshot or the sync cursor claims opens with `historyIncomplete`, and no snapshot
  // is saved over it (`cold-start-replay.ts`).
  let initialState: CollectionState;
  let replayedLog: Awaited<ReturnType<typeof storage.getAllEvents>> | undefined;
  let resaveSnapshot = false;
  let historyIncomplete = false;
  if (localSnapshot || syncCursor) {
    const [{ planColdStart }] = await coldStartChunks;
    ({
      snapshot: localSnapshot,
      replayedLog,
      resave: resaveSnapshot,
      historyIncomplete,
    } = await planColdStart(
      localSnapshot,
      () => storage.getAllEvents(),
      syncCursor?.remoteWatermarks,
    ));
  }

  if (localSnapshot) {
    // Overlap the storage delta read with snapshot deserialization on the main thread.
    const deltaPromise = storage.getEventsAfterLocalSeq(localSnapshot.localSeq);
    const [, { deserializeCollectionState, serializeLocalSnapshot }] = await coldStartChunks;
    // A fresh read from storage that nothing else holds: hydrate it without copying.
    initialState = deserializeCollectionState(localSnapshot.snapshot, { owned: true });
    const delta = await deltaPromise;
    if (delta.events.length > 0) {
      applyEventsWithDiff(initialState, delta.events);
    }
    if (resaveSnapshot) {
      compactAppliedEvents(initialState);
      storage
        .setLocalSnapshot({
          snapshot: serializeLocalSnapshot(initialState, {
            [meta.deviceId]: meta.seq,
            ...(syncCursor?.remoteWatermarks ?? {}),
          }),
          localSeq: Math.max(localSnapshot.localSeq, delta.maxLocalSeq),
          savedAt: Date.now(),
        })
        // The old record still boots, so a full disk only costs the faster start.
        .catch((err: unknown) => console.warn('Could not resave the local snapshot', err));
    }
  } else {
    let events = replayedLog ?? (await storage.getAllEvents());

    // Agent-friendly no-login dev mode (§10.2): auto-seed sample decks at fixed baseline epoch
    if (events.length === 0 && isDevMode && !meta.seeded) {
      const { buildSampleDeckEvents, SAMPLE_SEED_EPOCH_MS } = await import('@flash/core/samples');
      const factory = createEventFactory(meta.deviceId, meta.seq, meta.hlc);
      const seedEvents = buildSampleDeckEvents(factory, SAMPLE_SEED_EPOCH_MS);
      meta = {
        ...meta,
        seq: factory.getSeq(),
        hlc: factory.getHlc(),
        seeded: true,
      };
      // Together where the storage can (D11), as local edits are.
      if (storage.appendEventsWithMeta) {
        await storage.appendEventsWithMeta(seedEvents, meta);
      } else {
        await storage.appendEvents(seedEvents);
        await storage.setDeviceMeta(meta);
      }
      events = seedEvents;
    }

    initialState = applyEvents(createEmptyState(), events);
    if (events.length >= 200 || resaveSnapshot || historyIncomplete) {
      compactAppliedEvents(initialState);
    }

    // Save a local snapshot so later cold starts replay only the events after it
    if (events.length > 0 && !historyIncomplete) {
      if (events.length >= 200 || resaveSnapshot) {
        // Capture maxLocalSeq synchronously before rendering so post-render mutations cannot race ahead
        const [maxLocalSeq, [, { serializeLocalSnapshot }]] = await Promise.all([
          storage.getMaxLocalSeq(),
          coldStartChunks,
        ]);
        const snapPayload = serializeLocalSnapshot(initialState, {
          [meta.deviceId]: meta.seq,
          ...(syncCursor?.remoteWatermarks ?? {}),
        });
        storage
          .setLocalSnapshot({ snapshot: snapPayload, localSeq: maxLocalSeq, savedAt: Date.now() })
          .catch((err: unknown) => console.warn('Could not save the local snapshot', err));
      }
    }
  }

  mark?.('state');
  appRendered = true;
  if (import.meta.env.DEV) {
    requestAnimationFrame(() => {
      const marks = performance.getEntriesByType('mark').filter((m) => m.name.startsWith('boot:'));
      const times = marks.map((m) => `${m.name.slice(5)} ${m.startTime.toFixed(0)}`);
      console.info(
        `[boot] ms since navigation: ${times.join(', ')}, painted ${performance.now().toFixed(0)}`,
      );
    });
  }
  root.render(
    <StrictMode>
      <FlashcardsApp
        platform={platform}
        initialState={initialState}
        initialMeta={meta}
        {...(syncConfig !== undefined ? { initialSyncConfig: syncConfig } : {})}
        {...(syncCursor !== undefined ? { initialSyncCursor: syncCursor } : {})}
        {...(initialOAuthError !== undefined ? { initialOAuthError } : {})}
        {...(historyIncomplete ? { historyIncomplete } : {})}
        exposeWhenSaved={(whenSaved) => {
          // The app's first effects ran, so its first render was committed (and usually painted).
          mark?.('ready');
          saved = whenSaved;
          markBooted();
          // Direct-download desktop build: one update check, its own lazy chunk.
          if (nativeRuntime === 'tauri') {
            void import('./desktop-update.tsx')
              // The restart waits for queued writes; read `saved` then, so it is the latest one.
              .then((m) => m.startDesktopUpdateCheck(import.meta.env.DEV, async () => saved?.()))
              .catch(() => undefined);
          }
        }}
      />
    </StrictMode>,
  );
}

// Not top-level await (S7785): the waiting screen's lazy chunk (`other-tab.tsx`), loaded
// while boot waits for the writer lock, imports from this entry chunk. An import waits for that
// chunk to finish evaluating, so with top-level await here boot would wait on itself.
// A writer asked to hand over during a failed boot still does (`markBooted`).
// A failed boot renders nothing: the splash stays, and after 15 s shows its reload line (index.html).
// A collection that did not open in time (`lazy-storage.ts`) shows the retry screen at once.
// prettier-ignore
void boot().catch((err: unknown) => { // NOSONAR (S7785)
  markBooted();
  const stuck = (err as Error | null)?.name === 'StorageOpenTimeoutError';
  if (stuck) document.getElementById('boot-stuck')?.removeAttribute('hidden');
  throw err;
});
