import { clockLooksWrong, type CollectionState } from '@flash/core';
import type { DeviceMeta } from '@flash/platform';
import { useEffect, useRef, useState } from 'react';
import { requestSettingsSection } from '../settings/sectionRequest.ts';
import { useApp } from '../state/AppContext.tsx';
import { useSyncState } from '../state/syncStateStore.ts';
import { SECURE_KEYS_LOST_KV_KEY } from '../state/secureKeysNotice.ts';
import type { SyncUiState } from '../state/useSyncController.ts';
import type { NavTab } from './AppShell.tsx';

const SECURE_KEYS_LOST_MESSAGE =
  'This device lost the secure key that protected your sign-ins (this can happen after a system update or a restore). Your cards are safe. Please sign in again to resume syncing.';

/** Boot found the log without part of this device's history (`historyIncomplete`, CS-02/CS-04). */
const HISTORY_INCOMPLETE_MESSAGE =
  "Part of this device's saved history couldn't be read (it may come from a newer version of the app), so some cards or reviews may be missing here. What you study now is still saved. If you went back to an older version, update the app.";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const BANNER =
  'flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--accent-soft)] px-4 py-2 text-xs text-[var(--fg)]';

/** The weekly backup reminder: for collections no cloud or folder sync keeps (§4.4). */
function backupReminderDue(
  state: CollectionState,
  meta: DeviceMeta | null,
  sync: SyncUiState,
  now: number,
): boolean {
  // Automatic backups stay on the device, so they never hide it.
  if (sync.provider !== 'none' && sync.provider !== 'dev_channel') {
    if (sync.status !== 'reconnect_required') return false;
  }
  if (state.decks.size === 0) return false;
  const dismissedAt = meta?.backupReminderDismissedAt;
  if (dismissedAt !== undefined && now - dismissedAt < SEVEN_DAYS_MS) return false;
  if (meta?.lastBackupAt !== undefined) return now - meta.lastBackupAt > SEVEN_DAYS_MS;
  // Never backed up: shown once the user has recorded at least 5 reviews.
  let reviewCount = 0;
  for (const list of state.reviewsByCard.values()) {
    reviewCount += list.length;
    if (reviewCount >= 5) return true;
  }
  return false;
}

/**
 * The earliest time `backupReminderDue` can turn true without its other inputs changing: -Infinity
 * when nothing but those inputs holds it back, Infinity when only they can bring it on.
 */
function backupReminderDueFrom(
  state: CollectionState,
  meta: DeviceMeta | null,
  sync: SyncUiState,
): number {
  if (!backupReminderDue(state, meta, sync, Infinity)) return Infinity;
  const dismissedAt = meta?.backupReminderDismissedAt;
  const lastBackupAt = meta?.lastBackupAt;
  return Math.max(
    dismissedAt === undefined ? -Infinity : dismissedAt + SEVEN_DAYS_MS,
    // "More than seven days", so one millisecond past the mark.
    lastBackupAt === undefined ? -Infinity : lastBackupAt + SEVEN_DAYS_MS + 1,
  );
}

const HOUR_MS = 60 * 60 * 1000;

/** The latest seen time whose clock notice the learner dismissed (CS-06). */
const CLOCK_NOTICE_DISMISSED_KV_KEY = 'clock-notice-dismissed-seen';

/** The newest review time in the collection: O(all reviews), so only run off the render path. */
function latestReviewMs(state: CollectionState): number {
  let latest = 0;
  for (const list of state.reviewsByCard.values()) {
    for (const review of list) if (review.reviewed_at > latest) latest = review.reviewed_at;
  }
  return latest;
}

/**
 * The secure-keys-lost notice and the weekly backup reminder, at the top of the main viewport.
 * Both are rare, so AppShell loads this lazily, outside the initial chunk (§8).
 */
export function ShellNotices({ onSelectTab }: Readonly<{ onSelectTab: (tab: NavTab) => void }>) {
  const { platform, state, meta, undoStack, dismissBackupBanner, historyIncomplete } = useApp();
  const syncState = useSyncState();
  const storage = platform.storage;

  // The phone apps leave a plain flag when the sign-in secrets were lost (Android: the Keystore
  // key was lost and the secrets dropped; iOS: stored Keychain items are gone). Shown once; re-read
  // when the sync status changes (the loss is usually found by the first sync after launch).
  const [keysLost, setKeysLost] = useState(false);
  const keysDismissedRef = useRef(false);
  useEffect(() => {
    let live = true;
    storage
      .getKv(SECURE_KEYS_LOST_KV_KEY)
      .then((flag) => {
        // Once dismissed in this session, a later sync-status change never brings it back.
        if (live && flag !== undefined && !keysDismissedRef.current) setKeysLost(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [storage, syncState.status]);
  const dismissKeysLost = () => {
    keysDismissedRef.current = true;
    setKeysLost(false);
    storage.deleteKv(SECURE_KEYS_LOST_KV_KEY).catch(() => undefined);
  };

  // The clock the backup reminder is judged by: read at mount, then again when the reminder falls
  // due (checked at least hourly, so a sleeping device catches up) rather than on every render.
  const [now, setNow] = useState(() => Date.now());
  const showBackupReminder = backupReminderDue(state, meta, syncState, now);
  const backupDueFrom = backupReminderDueFrom(state, meta, syncState);
  useEffect(() => {
    if (showBackupReminder || backupDueFrom === Infinity) return undefined;
    const delayMs = Math.min(Math.max(0, backupDueFrom - Date.now()), HOUR_MS);
    const timer = setTimeout(() => setNow(Date.now()), delayMs);
    return () => clearTimeout(timer);
  }, [showBackupReminder, backupDueFrom, now]);

  // The clock notice (CS-06): shown when the latest time this device has seen is more than a day
  // after its own clock (its clock is behind, or a synced device's is ahead). The latest time is
  // this device's HLC wall (O(1); its own ratings move it) and the newest review time, which is
  // scanned only at mount, after each sync and when the collection is replaced, in a timer, never
  // per rating or render. Appends keep `state`'s identity, so a new one is a reset or hydrate; a
  // backup restore appends its events but clears the undo history, and an emptied undo stack is a
  // new array (an undo back to empty rescans too, which also catches a review it took away).
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const emptiedUndo = undoStack.length === 0 ? undoStack : undefined;
  const [latestReview, setLatestReview] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setLatestReview(latestReviewMs(stateRef.current)));
    return () => clearTimeout(timer);
  }, [syncState.lastSyncedAt, state, emptiedUndo]);
  const latestSeen = Math.max(meta?.hlc.wallMs ?? 0, latestReview);
  // A dismissed notice stays away until a still later time is seen, so a far-future review that
  // was already shown once does not bring it back every session after the clock is fixed.
  const [dismissedSeen, setDismissedSeen] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    storage
      .getKv<number>(CLOCK_NOTICE_DISMISSED_KV_KEY)
      .then((seen) => {
        if (live) setDismissedSeen(typeof seen === 'number' ? seen : 0);
      })
      .catch(() => {
        if (live) setDismissedSeen(0);
      });
    return () => {
      live = false;
    };
  }, [storage]);
  const dismissClock = () => {
    setDismissedSeen(latestSeen);
    storage.setKv(CLOCK_NOTICE_DISMISSED_KV_KEY, latestSeen).catch(() => undefined);
  };
  // Judged against the clock each time the latest seen time changes, off the render path; a
  // verdict for an older `latestSeen` is never shown.
  const [clockCheck, setClockCheck] = useState({ seen: -1, wrong: false });
  useEffect(() => {
    const timer = setTimeout(() =>
      setClockCheck({ seen: latestSeen, wrong: clockLooksWrong(Date.now(), latestSeen) }),
    );
    return () => clearTimeout(timer);
  }, [latestSeen]);
  const clockWrong =
    clockCheck.wrong &&
    clockCheck.seen === latestSeen &&
    dismissedSeen !== null &&
    latestSeen > dismissedSeen;

  return (
    <>
      {historyIncomplete && (
        <div role="alert" data-testid="history-incomplete-notice" className={BANNER}>
          <span className="min-w-0 flex-1 basis-48 break-words">{HISTORY_INCOMPLETE_MESSAGE}</span>
        </div>
      )}

      {clockWrong && (
        <div role="alert" data-testid="clock-wrong-notice" className={BANNER}>
          <span className="min-w-0 flex-1 basis-48 break-words">
            Your device clock looks wrong: some study times are dated{' '}
            {new Date(latestSeen).toLocaleDateString()}, later than today on this device. Check the
            date and time settings here and on your other synced devices, or reviews will be
            scheduled wrongly.
          </span>
          <button
            type="button"
            onClick={dismissClock}
            className="min-h-11 rounded-md px-2 py-1 text-[var(--muted)] hover:bg-[var(--surface-2)]"
          >
            Dismiss
          </button>
        </div>
      )}

      {keysLost && (
        <div role="alert" data-testid="secure-keys-lost-notice" className={BANNER}>
          <span className="min-w-0 flex-1 basis-48 break-words">{SECURE_KEYS_LOST_MESSAGE}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                dismissKeysLost();
                requestSettingsSection('sync');
                onSelectTab('settings');
              }}
              className="min-h-11 rounded-md bg-[var(--accent)] px-2.5 py-1 font-semibold text-white"
            >
              Sign in again
            </button>
            <button
              type="button"
              data-testid="secure-keys-lost-dismiss"
              onClick={dismissKeysLost}
              className="min-h-11 rounded-md px-2 py-1 text-[var(--muted)] hover:bg-[var(--surface-2)]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {showBackupReminder && (
        <div role="status" className={BANNER}>
          <span>Back up your collection regularly as a .flashpkg file.</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                requestSettingsSection('data');
                onSelectTab('settings');
              }}
              className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-semibold text-white"
            >
              Export Backup
            </button>
            <button
              type="button"
              onClick={() => void dismissBackupBanner()}
              className="rounded-md px-2 py-1 text-[var(--muted)] hover:bg-[var(--surface-2)]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );
}
