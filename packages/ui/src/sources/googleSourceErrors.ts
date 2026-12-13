import { isSyncTransportError } from '@flash/core';
import type { LinkedGoogleSource } from '@flash/platform';

/**
 * What a linked Google Sheet or Doc row says when a pull fails: plain wording, never Google's
 * own reply text, and a lost permission (HTTP 401 or 403) as "Permission needed" with the fix.
 */
export function googleSourceFailure(
  err: unknown,
  name: string,
): { status: 'permission_required' | 'error'; message: string } {
  if (isSyncTransportError(err)) {
    const lost =
      err.code === 'AUTH_REQUIRED' ||
      err.code === 'PERMISSION_DENIED' ||
      err.status === 401 ||
      err.status === 403;
    if (lost) {
      return {
        status: 'permission_required',
        message: `Permission needed: Google no longer lets this app read "${name}". Reconnect Google, or link the file again to grant access.`,
      };
    }
    return { status: 'error', message: plainTransportMessage(err.code, err.status, name) };
  }
  // A failed fetch, or a reply that was not what Google sends: not the user's to read.
  if (err instanceof TypeError || err instanceof SyntaxError) {
    return { status: 'error', message: plainTransportMessage('UNKNOWN', undefined, name) };
  }
  // The app's own errors (the deck limit, a held archive) are already plain.
  return { status: 'error', message: err instanceof Error ? err.message : String(err) };
}

function plainTransportMessage(code: string, status: number | undefined, name: string): string {
  switch (code) {
    case 'NOT_FOUND':
      return `"${name}" was not found in Google Drive. It may have been deleted, or moved to the trash.`;
    case 'RATE_LIMITED':
      return 'Google is busy right now. Try again in a few minutes.';
    case 'NETWORK':
      return 'Could not reach Google. Check your connection and try again.';
    default: {
      const suffix = status ? ` (error ${status})` : '';
      return `Could not refresh "${name}" from Google${suffix}. Try again later.`;
    }
  }
}

/** Marks a failed Sheet or Doc row and returns what it now says. */
export function markGoogleSourceFailed(src: LinkedGoogleSource, err: unknown): string {
  const failure = googleSourceFailure(err, src.name);
  src.lastStatus = failure.status;
  src.lastError = failure.message;
  delete src.skipReason;
  return failure.message;
}
