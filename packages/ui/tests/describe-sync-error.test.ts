import { SyncTransportError } from '@flash/core';
import { describe, expect, it } from 'vitest';
import { describePackError, describeSyncError } from '../src/sync/describeSyncError.ts';

describe('describeSyncError', () => {
  it('returns calm offline copy when offline', () => {
    expect(describeSyncError(new Error('Failed to fetch'), false)).toMatch(/offline/i);
  });

  it('maps SyncTransportError codes to calm plain English without protocol jargon', () => {
    expect(describeSyncError(new SyncTransportError('AUTH_REQUIRED', 'HTTP 401'))).toMatch(
      /sign-in expired/i,
    );
    expect(describeSyncError(new SyncTransportError('RATE_LIMITED', 'HTTP 429'))).toMatch(
      /busy right now/i,
    );
    expect(describeSyncError(new SyncTransportError('NETWORK', 'Failed to fetch'))).toMatch(
      /check your connection/i,
    );
    expect(
      describeSyncError(new SyncTransportError('NETWORK', 'Sync timed out after 30s')),
    ).toMatch(/timed out/i);
  });

  it('strips raw OAuth / token helper jargon while preserving format-version upgrade notices', () => {
    const oauthMsg = describeSyncError(new Error('OAuth state verification failed (token helper)'));
    expect(oauthMsg).not.toMatch(/oauth|token helper|state verification/i);
    expect(oauthMsg).toMatch(/sign-in/i);

    const fmtMsg = describeSyncError(
      new Error('Sync store uses format v2, newer than this app supports.'),
    );
    expect(fmtMsg).toContain('format v2');
  });
});

describe('describePackError', () => {
  it('maps offline, storage-quota, integrity, and network errors to learner-friendly messages', () => {
    expect(describePackError(new Error('Failed to fetch'), false)).toMatch(/offline/i);
    expect(describePackError(new Error('QuotaExceededError: storage full'))).toMatch(
      /free storage/i,
    );
    expect(describePackError(new Error('SHA-256 checksum mismatch'))).not.toMatch(/sha-256/i);
    expect(describePackError(new Error('Failed to fetch'))).toMatch(/check your connection/i);
  });
});
