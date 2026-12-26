import { isSyncTransportError, type SyncRunResult } from '@flash/core';
import type { SyncProviderKind } from '@flash/platform';
import { isNavigatorOnline, isNetworkSyncProvider } from '../state/syncShell.ts';

export interface SyncFailure {
  status: 'offline' | 'reconnect_required' | 'error';
  message: string;
}

const OFFLINE_MESSAGE =
  "You're offline. Your cards are saved on this device and will sync once you're back online.";

/** What the browsers say when a request never got through ("Load failed" is Safari's, not "Upload failed"). */
const CONNECTION_PROBLEM = /failed to fetch|network|\bload failed|abort|internet connection/i;
/** Browser and system wordings; Chrome's database says "full disk". */
const DISK_FULL =
  /quota|storage full|not enough (?:free )?(?:space|storage)|full disk|disk (?:is )?full|no space left/i;
const TIMED_OUT = /timed?[\s-]*out/i;

/** Access is gone until the learner acts; what they have to do depends on where the sync lives. */
function reconnectMessage(provider: SyncProviderKind, refused: boolean): string {
  if (provider === 'local_folder') {
    return 'The app needs your permission to open the sync folder again. Tap Reconnect Folder.';
  }
  if (provider === 'icloud') {
    return "iCloud Drive isn't available. Sign in to iCloud and turn on iCloud Drive for this app in your device's settings, then try again.";
  }
  // A full Google Drive answers with the same "forbidden" as a lost permission.
  return refused
    ? "Your sync service refused access. Check that its storage isn't full, then tap Reconnect."
    : 'Your sign-in expired. Tap Reconnect to resume syncing.';
}

function connectionMessage(raw: string, provider: SyncProviderKind): string {
  if (provider === 'local_folder') {
    return "The sync folder didn't answer. Check that it's still there, then try again.";
  }
  return TIMED_OUT.test(raw)
    ? 'Sync timed out. Check your connection and try again.'
    : "Couldn't reach your sync service. Check your connection and try again.";
}

function otherSyncErrorMessage(raw: string, provider: SyncProviderKind): string {
  if (/format v\d+/i.test(raw)) return raw;
  if (/insufficient_space|quota|HTTP 507/i.test(raw)) {
    return 'Your sync storage is full. Free up some space there, then try again.';
  }
  if (/token helper|oauth|pkce|state verification|\bHTTP 40[13]\b/i.test(raw)) {
    return 'Sign-in could not be completed. Tap Reconnect or try again in a moment.';
  }
  if (TIMED_OUT.test(raw) || CONNECTION_PROBLEM.test(raw)) return connectionMessage(raw, provider);
  return "Sync couldn't finish right now. Your cards are safe on this device — try again in a moment.";
}

/**
 * What a failed sync shows: its status and its message, decided together so the two never
 * disagree. The message is calm, learner-facing language without protocol jargon (`OAuth state`,
 * `token helper`, `HTTP 401`, `Failed to fetch`), except notices written for the learner, like the
 * one about a newer format version.
 *
 * Offline explains a failure only where the sync needs the internet, not for a folder on this
 * device or iCloud Drive's local copy.
 */
export function describeSyncFailure(
  err: unknown,
  provider: SyncProviderKind,
  isOnline = isNavigatorOnline(),
): SyncFailure {
  if (!isOnline && isNetworkSyncProvider(provider)) {
    return { status: 'offline', message: OFFLINE_MESSAGE };
  }
  const raw = err instanceof Error ? err.message : String(err);
  if (isSyncTransportError(err)) {
    switch (err.code) {
      case 'AUTH_REQUIRED':
      case 'PERMISSION_DENIED':
        return {
          status: 'reconnect_required',
          message: reconnectMessage(provider, err.code === 'PERMISSION_DENIED'),
        };
      case 'RATE_LIMITED':
        return {
          status: 'error',
          message: 'Your sync service is busy right now. Try again in a few minutes.',
        };
      case 'NETWORK':
        return isOnline || provider === 'local_folder'
          ? { status: 'error', message: connectionMessage(raw, provider) }
          : { status: 'offline', message: OFFLINE_MESSAGE };
      default:
        break;
    }
  }
  return { status: 'error', message: otherSyncErrorMessage(raw, provider) };
}

/**
 * What a sync that finished still has to tell the learner, or `undefined` when all is well. The
 * engine's own warnings name change ids and segment numbers, which mean nothing to them.
 */
export function describeSyncNotice(
  result: Pick<SyncRunResult, 'message' | 'pushWarnings' | 'pullWarnings'>,
): string | undefined {
  if (result.message !== undefined) return result.message;
  if (result.pushWarnings?.length) {
    // Trying again never gets past it: every later change waits behind the one that is too big.
    return 'One change on this device is too big to sync, so it and every change after it stay on this device only. Export a backup to keep them safe.';
  }
  if (result.pullWarnings?.length) {
    return "Some changes from another device couldn't be read. The next sync will try them again.";
  }
  return undefined;
}

/**
 * Plain-English error messages for dictionary and stroke packs: downloading one, importing one
 * from a file, or removing one. Offline explains only a failed download.
 */
export function describePackError(err: unknown, isOnline = isNavigatorOnline()): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (DISK_FULL.test(raw) || (err instanceof Error && err.name === 'QuotaExceededError')) {
    return 'Not enough free storage on this device for this dictionary.';
  }
  if (/sha-?256|checksum|integrity|corrupt/i.test(raw)) {
    return "That dictionary file couldn't be verified. Try downloading it again.";
  }
  if (err instanceof Error && err.name === 'PackValidationError') {
    if (/invalid pack url/i.test(raw)) {
      return "That address can't be used. Enter one that starts with https://.";
    }
    return /catalog|packs\.json/i.test(raw)
      ? "That address doesn't have a dictionary list this app can read."
      : "That file isn't a dictionary this app can read. Try downloading it again.";
  }
  if (CONNECTION_PROBLEM.test(raw) || TIMED_OUT.test(raw) || /\bHTTP [45]\d\d\b/.test(raw)) {
    return isOnline
      ? "Couldn't download the dictionary right now. Check your connection and try again."
      : "You're offline. Connect to the internet to download this dictionary.";
  }
  return raw || "Couldn't finish installing this dictionary. Try again in a moment.";
}
