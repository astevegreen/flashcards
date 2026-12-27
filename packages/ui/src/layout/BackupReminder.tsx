import type { CollectionState } from '@flash/core';
import { isStarterDeck } from '@flash/core/license';
import type { DeviceMeta } from '@flash/platform';
import { useEffect, useState } from 'react';
import { backupFileName } from '../export/backupFileName.ts';
import { isExportCancelled } from '../export/exportCancelled.ts';
import { isNativeShell } from '../platform/nativeShell.ts';
import { useApp } from '../state/AppContext.tsx';
import { useSyncState } from '../state/syncStateStore.ts';
import type { SyncUiState } from '../state/useSyncController.ts';

const HOUR_MS = 60 * 60 * 1000;
/** Seeded cards are numbered 0, 1, 2…; a typed one by the clock, so far above this. */
const HIGHEST_SEED_ORDER = 1_000_000;
const SEVEN_DAYS_MS = 7 * 24 * HOUR_MS;

/**
 * Whether the learner has made or imported a card, or answered a few: until then there is nothing
 * of theirs to lose. The scan ends at the first card of their own. Cards imported from a file into a
 * starter deck look like its own, so there the answers bring the reminder.
 */
function hasOwnWork(state: CollectionState): boolean {
  if (state.reviewsByCard.hasAtLeast(5)) return true;
  const seededDecks = new Set<string>();
  for (const deck of state.decks.values()) if (isStarterDeck(deck)) seededDecks.add(deck.id);
  for (const note of state.notes.values()) {
    // A card typed into a starter deck is the learner's own too.
    if (!seededDecks.has(note.deck_id) || note.created_order > HIGHEST_SEED_ORDER) return true;
  }
  return false;
}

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
  return hasOwnWork(state);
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

type SaveStep =
  { step: 'idle' } | { step: 'saving' } | { step: 'saved'; fileName: string } | { step: 'failed' };

function reminderText(save: SaveStep, provider: SyncUiState['provider']): string {
  if (save.step === 'saving') return 'Saving your backup…';
  if (save.step === 'saved') return `Backup saved as ${save.fileName}.`;
  if (save.step === 'failed') return 'The backup could not be saved. Please try again.';
  if (provider !== 'none') return 'Save a copy of your cards now and then.';
  const where = isNativeShell() ? 'on this device' : 'in this browser';
  return `Your cards are kept only ${where}. Save a copy now and then.`;
}

/**
 * The one place the app says unasked that cards can be lost: a calm strip at the top of the page, in the
 * flow so it covers nothing. Its button saves the full backup file at once.
 */
export function BackupReminder({ className }: Readonly<{ className: string }>) {
  const { platform, state, meta, getState, markBackupCompleted, dismissBackupBanner } = useApp();
  const syncState = useSyncState();
  const [save, setSave] = useState<SaveStep>({ step: 'idle' });

  // The clock the reminder is judged by: read at mount, then again when it falls due (checked at
  // least hourly, so a sleeping device catches up) rather than on every render.
  const [now, setNow] = useState(() => Date.now());
  const due = backupReminderDue(state, meta, syncState, now);
  const dueFrom = backupReminderDueFrom(state, meta, syncState);
  useEffect(() => {
    if (due || dueFrom === Infinity) return undefined;
    const delayMs = Math.min(Math.max(0, dueFrom - Date.now()), HOUR_MS);
    const timer = setTimeout(() => setNow(Date.now()), delayMs);
    return () => clearTimeout(timer);
  }, [due, dueFrom, now]);

  const exportBackup = async () => {
    setSave({ step: 'saving' });
    try {
      const { saveFullBackupFile } = await import('../backups/backupRunner.ts');
      const fileName = backupFileName(Date.now());
      await saveFullBackupFile(platform, getState(), {
        deviceId: meta?.deviceId ?? platform.deviceId,
        ...(meta?.collectionId !== undefined ? { collectionId: meta.collectionId } : {}),
        fileName,
      });
      await markBackupCompleted();
      setSave({ step: 'saved', fileName });
    } catch (err) {
      setSave({ step: isExportCancelled(err) ? 'idle' : 'failed' });
    }
  };

  // A saved backup ends the reminder, but its answer stays until it is dismissed.
  const saved = save.step === 'saved';
  if (!due && save.step === 'idle') return null;
  return (
    <div role="status" data-testid="backup-reminder" className={className}>
      <span className="min-w-0 flex-1 basis-48 break-words">
        {reminderText(save, syncState.provider)}
      </span>
      <div className="flex items-center gap-2">
        {!saved && (
          <button
            type="button"
            disabled={save.step === 'saving'}
            onClick={() => void exportBackup()}
            className="min-h-11 rounded-md bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--on-accent)] disabled:opacity-60"
          >
            Export Backup
          </button>
        )}
        <button
          type="button"
          disabled={save.step === 'saving'}
          onClick={() => {
            setSave({ step: 'idle' });
            if (!saved) void dismissBackupBanner();
          }}
          className="min-h-11 rounded-md px-2 py-1 text-[var(--muted)] hover:bg-[var(--surface-2)]"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
