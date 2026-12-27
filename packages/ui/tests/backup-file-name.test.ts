import { afterEach, describe, expect, it } from 'vitest';
import { backupFileName } from '../src/export/backupFileName.ts';

const zone = process.env['TZ'];
afterEach(() => {
  if (zone === undefined) delete process.env['TZ'];
  else process.env['TZ'] = zone;
});

describe('backupFileName', () => {
  it.each([
    // One moment, two calendar days: evening in New York, already the next day in UTC and Seoul.
    ['America/New_York', 'flashcards-backup-2026-01-05.flashpkg'],
    ['Asia/Seoul', 'flashcards-backup-2026-01-06.flashpkg'],
  ])('is dated by the day on the device in %s', (tz, name) => {
    process.env['TZ'] = tz;
    expect(backupFileName(Date.UTC(2026, 0, 6, 2, 30))).toBe(name);
  });
});
