import { SyncTransportError } from '@flash/core';
import { PackValidationError } from '@flash/core/dictionary';
import { describe, expect, it } from 'vitest';
import {
  describePackError,
  describeSyncFailure,
  describeSyncNotice,
} from '../src/sync/describeSyncError.ts';

const online = (err: unknown) => describeSyncFailure(err, 'google_drive', true);

describe('describeSyncFailure', () => {
  it('says a cloud sync is offline whatever error being offline produced', () => {
    for (const err of [
      new Error('Failed to fetch'),
      new SyncTransportError('NETWORK', 'Failed to fetch'),
      new SyncTransportError('AUTH_REQUIRED', 'Google session expired'),
      new SyncTransportError('UNKNOWN', 'odd'),
    ]) {
      const failure = describeSyncFailure(err, 'google_drive', false);
      expect(failure.status).toBe('offline');
      expect(failure.message).toMatch(/offline/i);
    }
  });

  it('maps SyncTransportError codes to calm plain English without protocol jargon', () => {
    expect(online(new SyncTransportError('AUTH_REQUIRED', 'HTTP 401'))).toEqual({
      status: 'reconnect_required',
      message: expect.stringMatching(/sign-in expired/i) as string,
    });
    // Drive answers a full account with the same 403, so signing in again may not be the fix.
    expect(online(new SyncTransportError('PERMISSION_DENIED', 'HTTP 403', 403))).toEqual({
      status: 'reconnect_required',
      message: expect.stringMatching(/storage isn't full.*Reconnect/) as string,
    });
    expect(online(new SyncTransportError('RATE_LIMITED', 'HTTP 429')).message).toMatch(
      /busy right now/i,
    );
    expect(online(new SyncTransportError('NETWORK', 'Failed to fetch'))).toEqual({
      status: 'error',
      message: expect.stringMatching(/check your connection/i) as string,
    });
    expect(online(new SyncTransportError('NETWORK', 'Sync timed out after 30s')).message).toMatch(
      /timed out/i,
    );
  });

  it('strips raw OAuth / token helper jargon while preserving format-version upgrade notices', () => {
    const oauth = online(new Error('OAuth state verification failed (token helper)')).message;
    expect(oauth).not.toMatch(/oauth|token helper|state verification/i);
    expect(oauth).toMatch(/sign-in/i);
    expect(online(new Error('Upload failed (HTTP 403).')).message).toMatch(/sign-in/i);

    const format = online(new Error('Sync store uses format v2, newer than this app supports.'));
    expect(format.message).toContain('format v2');
  });

  it('does not take digits in a file path for a sign-in problem', () => {
    const err = new SyncTransportError('UNKNOWN', 'Upload failed for "sync/v1/devices/a401c403"');
    expect(online(err).message).toMatch(/couldn't finish right now/i);
  });

  it('asks for the folder, not a sign-in, when a local folder needs permission', () => {
    const denied = new SyncTransportError('PERMISSION_DENIED', 'Permission needed');
    for (const isOnline of [true, false]) {
      const failure = describeSyncFailure(denied, 'local_folder', isOnline);
      expect(failure.status).toBe('reconnect_required');
      expect(failure.message).toMatch(/sync folder.*Reconnect Folder/);
      expect(failure.message).not.toMatch(/sign-in|offline/i);
    }
  });

  it('names the iCloud Drive settings, as iCloud has no Reconnect button', () => {
    const err = new SyncTransportError('AUTH_REQUIRED', 'iCloud Drive is not available.');
    const { message } = describeSyncFailure(err, 'icloud', true);
    expect(message).toMatch(/iCloud Drive/);
    expect(message).not.toMatch(/Reconnect/);
  });

  it('calls a local copy of iCloud Drive offline only when the network was the problem', () => {
    const waiting = new SyncTransportError('NETWORK', 'iCloud Drive could not provide a file');
    expect(describeSyncFailure(waiting, 'icloud', false).status).toBe('offline');
    expect(describeSyncFailure(new Error('odd'), 'icloud', false).status).toBe('error');
  });

  it('never blames the internet for a slow local folder', () => {
    const slow = new SyncTransportError('NETWORK', 'Sync timed out after 90 s');
    for (const isOnline of [true, false]) {
      const failure = describeSyncFailure(slow, 'local_folder', isOnline);
      expect(failure.status).toBe('error');
      expect(failure.message).toMatch(/sync folder/);
      expect(failure.message).not.toMatch(/offline|online|connection/i);
    }
  });

  it('says so when the sync storage is full', () => {
    const err = new SyncTransportError(
      'UNKNOWN',
      'Dropbox upload failed: path/insufficient_space/',
    );
    expect(online(err).message).toMatch(/storage is full/i);
  });
});

describe('describeSyncNotice', () => {
  it('says nothing after a clean sync', () => {
    expect(describeSyncNotice({})).toBeUndefined();
    expect(describeSyncNotice({ pushWarnings: [], pullWarnings: [] })).toBeUndefined();
  });

  it('does not suggest trying again for a change that is too big to ever sync', () => {
    const notice = describeSyncNotice({
      pushWarnings: ["Sync can't upload change e1 (NoteUpserted, #123)"],
      pullWarnings: ['Segment 4 from device d1 could not be read'],
    });
    expect(notice).toMatch(/stay on this device only.*backup/i);
    expect(notice).not.toMatch(/try again|NoteUpserted/i);
  });

  it('puts an unreadable upload from another device in plain words', () => {
    const notice = describeSyncNotice({
      pullWarnings: ['Segment 4 from device d1 could not be read'],
    });
    expect(notice).toMatch(/another device.*next sync/i);
    expect(notice).not.toMatch(/segment/i);
  });

  it('keeps a message already written for the learner', () => {
    expect(describeSyncNotice({ message: 'Update the app.', pushWarnings: ['x'] })).toBe(
      'Update the app.',
    );
  });
});

describe('describePackError', () => {
  it('recognises a full disk however the system words it', () => {
    for (const text of [
      'Encountered full disk while opening backing store for indexedDB.open.',
      'No space left on device',
    ]) {
      expect(describePackError(new Error(text), true)).toMatch(/free storage/i);
    }
    const silent = Object.assign(new Error(''), { name: 'QuotaExceededError' });
    expect(describePackError(silent, true)).toMatch(/free storage/i);
  });

  it('maps offline, storage-quota, integrity, and network errors to learner-friendly messages', () => {
    expect(describePackError(new Error('Failed to fetch'), false)).toMatch(/offline/i);
    expect(describePackError(new Error('QuotaExceededError: storage full'), true)).toMatch(
      /free storage/i,
    );
    expect(describePackError(new Error('SHA-256 checksum mismatch'), true)).not.toMatch(/sha-256/i);
    expect(describePackError(new Error('Failed to fetch'), true)).toMatch(/check your connection/i);
    expect(
      describePackError(new Error('Failed to download pack from "https://x" (HTTP 403).'), true),
    ).toMatch(/couldn't download/i);
  });

  it('blames the file, not the connection, for a bad local file while offline', () => {
    const err = new PackValidationError('Pack archive is missing manifest object.');
    expect(describePackError(err, false)).toMatch(/isn't a dictionary/i);
  });

  it('explains a bad catalog address', () => {
    const unsafe = new PackValidationError('Unsafe or invalid pack URL "http://x".');
    expect(describePackError(unsafe, true)).toMatch(/https:\/\//);
    const wrong = new PackValidationError('Invalid packs.json catalog schema.');
    expect(describePackError(wrong, true)).toMatch(/dictionary list/i);
  });

  it('keeps an error already written for the learner', () => {
    const text = 'JMdict is a sharded pack: install it from its catalog or URL, not from a file.';
    expect(describePackError(new Error(text), false)).toBe(text);
  });
});
