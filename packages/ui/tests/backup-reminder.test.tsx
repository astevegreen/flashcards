// @vitest-environment happy-dom
// The backup reminder strip at the top of the page: its button saves the backup file at once and
// says so.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutoBackupRuntime } from '../src/backups/AutoBackupRuntime.tsx';
import { BackupReminder } from '../src/layout/BackupReminder.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';
import { settle } from './helpers/settings-sections.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  vi.useRealTimers();
  mounted = await teardownMounted(mounted);
});

const strip = (m: Mounted) => byTestId(m, 'backup-reminder');
const button = (m: Mounted, name: string) =>
  must(
    [...must(strip(m), 'strip').querySelectorAll('button')].find((b) => b.textContent === name),
    name,
  );

/** The strip, due because the last backup was eight days ago. */
async function mountDue(downloadFile: () => Promise<void>): Promise<Mounted> {
  const platform = createTestPlatform(createMemoryStorage(), { files: { downloadFile } as never });
  const m = await mountWithApp(<BackupReminder className="" />, {
    platform,
    initialEvents: sampleEvents(),
  });
  mounted = m;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() - 8 * 24 * 60 * 60 * 1000);
  await act(async () => m.app().markBackupCompleted());
  vi.useRealTimers();
  await settle(() => expect(strip(m)).not.toBeNull());
  return m;
}

describe('when the reminder comes', () => {
  it('not over a collection of only seeded decks, then with the first card of your own', async () => {
    mounted = await mountWithApp(<BackupReminder className="" />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    expect(strip(m)).toBeNull();
    const deck = must([...m.app().state.decks.values()][0]);
    await act(async () => {
      m.app().emitEvents([
        m
          .app()
          .getEventFactory()
          .create(
            'NoteUpserted',
            {
              note_id: 'own-note',
              deck_id: deck.id,
              source_key: 'own',
              fields: {},
              tags: [],
              provenance: { source: 'user', reviewed: true },
              created_order: Date.now(),
            },
            Date.now(),
          ),
      ]);
    });
    await settle(() =>
      expect(strip(m)?.textContent).toContain(
        'Your cards are kept only in this browser. Save a copy now and then.',
      ),
    );
  });

  it('asks for lasting storage at the start, and shows nothing when the browser refuses', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const storage = createMemoryStorage();
    const asked = vi.spyOn(storage, 'requestPersistence').mockResolvedValue(false);
    mounted = await mountWithApp(<AutoBackupRuntime />, {
      platform: createTestPlatform(storage),
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    vi.useRealTimers();
    await flush();
    expect(m.container.innerHTML).toBe('');
  });
});

describe('Export Backup on the reminder', () => {
  it('saves the full backup file at once, and says so until dismissed', async () => {
    const downloadFile = vi.fn(async () => {});
    const m = await mountDue(downloadFile);
    await click(button(m, 'Export Backup'));
    await settle(() =>
      expect(strip(m)?.textContent).toMatch(
        /^Backup saved as flashcards-backup-\d{4}-\d\d-\d\d\.flashpkg\./,
      ),
    );
    expect(downloadFile).toHaveBeenCalledTimes(1);
    expect(Date.now() - (m.app().meta?.lastBackupAt ?? 0)).toBeLessThan(60_000);
    expect(strip(m)?.textContent).not.toContain('Export Backup');
    await click(button(m, 'Dismiss'));
    expect(strip(m)).toBeNull();
  });

  it('says when the file could not be saved, and can be pressed again', async () => {
    const downloadFile = vi.fn(async () => {
      throw new Error('disk full');
    });
    const m = await mountDue(downloadFile);
    await click(button(m, 'Export Backup'));
    await settle(() => expect(strip(m)?.textContent).toContain('could not be saved'));
    expect(button(m, 'Export Backup').disabled).toBe(false);
  });
});
