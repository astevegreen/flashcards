import type { RatingButtonMode, StudyOrder } from '@flash/core';
import type { TtsProviderConfig } from '@flash/platform';
import { formatReminderTime, type StudyReminderConfig } from '../reminders/reminderConfig.ts';
import { isCloudTtsConfigured } from '../state/useAudioController.ts';
import type { SyncUiState } from '../state/useSyncController.ts';
import type { CardTextSize } from '../study/cardTextSize.ts';
import { syncProviderInfo } from '../sync/syncProviders.ts';
import { BUILTIN_THEMES, PRESET_THEMES, type CustomTheme } from '../theme/theme.ts';

/**
 * The value line of each Settings row, as pure functions (`SectionValue.tsx` feeds them). Only
 * Settings loads this file: `sectionRequest.ts` is the one that loads with the study screen (§8).
 */

export interface SectionValueText {
  text: string;
  /** Something is waiting for the user, so the row stands out while closed. */
  attention?: boolean;
}

const join = (...parts: readonly (string | undefined)[]): string =>
  parts.filter(Boolean).join(' · ');

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'} ago`;

/** "just now", "5 min ago", "2 hours ago", "3 days ago", then the date. */
export function timeAgo(thenMs: number, nowMs: number): string {
  const elapsed = nowMs - thenMs;
  if (elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < DAY_MS) return count(Math.floor(elapsed / HOUR_MS), 'hour');
  if (elapsed < 30 * DAY_MS) return count(Math.floor(elapsed / DAY_MS), 'day');
  return `on ${new Date(thenMs).toLocaleDateString()}`;
}

export function studyValue(
  ratingButtons: RatingButtonMode,
  order: StudyOrder,
  /** Undefined until it has been read from the device. */
  reminder: StudyReminderConfig | undefined,
): string {
  const time = reminder?.enabled ? formatReminderTime(reminder) : 'off';
  return join(
    `${ratingButtons} rating buttons`,
    order === 'random' ? 'Random order' : 'Deck order',
    reminder && `Reminder ${time}`,
  );
}

const TEXT_SIZE: Readonly<Record<CardTextSize, string>> = {
  s: 'Small text',
  m: 'Medium text',
  l: 'Large text',
  xl: 'Extra large text',
};

export function appearanceValue(
  themeId: string,
  customs: readonly CustomTheme[],
  size: CardTextSize,
): string {
  const theme = [...BUILTIN_THEMES, ...PRESET_THEMES, ...customs].find((t) => t.id === themeId);
  return join(theme?.name, TEXT_SIZE[size]);
}

/** The voice cards are read with, or undefined while it isn't known. */
export function voiceLabel(
  tts: TtsProviderConfig | undefined,
  deviceVoice: boolean | undefined,
): string | undefined {
  if (!tts) return undefined;
  if (isCloudTtsConfigured(tts)) return tts.provider === 'azure' ? 'Azure voice' : 'Google voice';
  if (deviceVoice === undefined) return undefined;
  return deviceVoice ? 'Device voice' : 'No device voice';
}

export function languagesValue(names: readonly string[], voice: string | undefined): string {
  return join(names.join(', ') || 'No languages chosen', voice);
}

const providerName = (provider: SyncUiState['provider']): string => {
  if (provider === 'none') return 'Not connected';
  return provider === 'dev_channel' ? 'Dev channel' : syncProviderInfo(provider).label;
};

/**
 * What stops sync until the user acts, if anything. `readOnly` alone doesn't say: an outdated app
 * and an account that holds another collection both set it, and it outlasts a later sign-out.
 */
function syncProblem(sync: SyncUiState): string | undefined {
  if (sync.collectionChoice) return 'Choose a collection';
  if (sync.status === 'upgrade_required') return 'Update the app to sync';
  if (sync.status === 'reconnect_required') return 'Reconnect needed';
  if (sync.status === 'error' || sync.errorMessage) return 'Sync problem';
  return undefined;
}

export function syncValue(
  sync: SyncUiState,
  /** `useSyncNeedsAttention()`: also true for an add-device link waiting to be finished. */
  needsAttention: boolean,
  nowMs: number,
): SectionValueText {
  const connected = sync.provider !== 'none';
  const name = providerName(sync.provider);
  const problem = syncProblem(sync) ?? (needsAttention ? 'Finish adding this device' : undefined);
  if (problem) return { text: join(connected ? name : undefined, problem), attention: true };
  if (!connected) return { text: name };
  if (sync.status === 'offline') return { text: join(name, 'Offline') };
  // A routine sync keeps the last time on show, so the row doesn't flicker.
  if (sync.lastSyncedAt) return { text: join(name, `Synced ${timeAgo(sync.lastSyncedAt, nowMs)}`) };
  return { text: join(name, sync.status === 'syncing' ? 'Syncing…' : 'Not synced yet') };
}

/** `lastBackupAt` is the last file the user saved; automatic backups don't set it. */
export function backupValue(lastBackupAt: number | undefined, nowMs: number): string {
  return lastBackupAt
    ? `Last backup file ${timeAgo(lastBackupAt, nowMs)}`
    : 'No backup file saved yet';
}
