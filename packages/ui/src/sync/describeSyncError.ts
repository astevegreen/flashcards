import { isSyncTransportError } from '@flash/core';

/**
 * Turns a raw sync, OAuth, or network error into calm, learner-facing language without exposing
 * protocol jargon (`OAuth state`, `token helper`, `HTTP 401`, `Failed to fetch`).
 * Preserves intentional human messages like format-version upgrade notices.
 */
export function describeSyncError(err: unknown, isOnline = true): string {
  if (!isOnline) {
    return "You're offline. Your cards are saved on this device and will sync once you're back online.";
  }
  const raw = err instanceof Error ? err.message : String(err);
  if (isSyncTransportError(err)) {
    switch (err.code) {
      case 'AUTH_REQUIRED':
      case 'PERMISSION_DENIED':
        return 'Your sign-in expired. Tap Reconnect to resume syncing.';
      case 'RATE_LIMITED':
        return 'Your sync service is busy right now. Try again in a few minutes.';
      case 'NETWORK':
        if (/timed?\s*out/i.test(raw)) {
          return 'Sync timed out. Check your connection and try again.';
        }
        return "Couldn't reach your sync service. Check your connection and try again.";
      default:
        break;
    }
  }
  if (/format v\d+/i.test(raw)) return raw;
  if (/token helper|oauth|pkce|state verification|401|403/i.test(raw)) {
    return 'Sign-in could not be completed. Tap Reconnect or try again in a moment.';
  }
  if (/timed?\s*out/i.test(raw)) {
    return 'Sync timed out. Check your connection and try again.';
  }
  if (/failed to fetch|network|load failed|abort/i.test(raw)) {
    return "Couldn't reach your sync service. Check your connection and try again.";
  }
  return "Sync couldn't finish right now. Your cards are safe on this device — try again in a moment.";
}

/** Plain-English error messages for offline dictionary and stroke pack downloads. */
export function describePackError(err: unknown, isOnline = true): string {
  if (!isOnline) {
    return "You're offline. Connect to the internet to download this dictionary.";
  }
  const raw = err instanceof Error ? err.message : String(err);
  if (/quota|storage|disk|space/i.test(raw)) {
    return 'Not enough free storage on this device for this dictionary.';
  }
  if (/sha-?256|checksum|integrity|hash|schema|corrupt|invalid json/i.test(raw)) {
    return "That dictionary file couldn't be verified. Try downloading it again.";
  }
  if (/failed to fetch|network|load failed|timeout|http\s*5\d\d|http\s*404/i.test(raw)) {
    return "Couldn't download the dictionary right now. Check your connection and try again.";
  }
  return raw || "Couldn't finish installing this dictionary. Try again in a moment.";
}
