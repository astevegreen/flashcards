// A linked desktop folder that can no longer be reached fails as the web adapter's
// `PERMISSION_DENIED`, so a scan stops with one "Permission needed" row; one bad file still fails
// on its own.
import { isSyncTransportError } from '@flash/core';
import { describe, expect, it } from 'vitest';
import { TauriLocalFolderWatcher, TauriSqliteStorage, type TauriFsBridge } from '../src/index.ts';
import { memoryTauriDb } from './support/memory-tauri-db.ts';

interface Disk {
  /** The linked folder is still there. */
  rootExists: boolean;
  /** What every read, list and write rejects with (tauri-plugin-fs rejects with a string). */
  failWith?: unknown;
  /** Checking whether the folder exists is itself refused. */
  existsRefused?: boolean;
}

function bridge(disk: Disk, withExists = true): TauriFsBridge {
  const fail = async () => {
    if (disk.failWith !== undefined) throw disk.failWith;
  };
  return {
    pickDirectory: async () => ({ path: '/notes', name: 'Notes' }),
    listDirectoryFiles: async () => {
      await fail();
      return [{ relativePath: 'words.csv', name: 'words.csv', size: 1, lastModified: 1 }];
    },
    readFileBytes: async () => {
      await fail();
      return new Uint8Array([1]);
    },
    writeFileBytes: fail,
    moveFile: fail,
    ...(withExists
      ? {
          pathExists: async (abs: string) => {
            if (disk.existsRefused) throw new Error('Access is denied. (os error 5)');
            return abs !== '/notes' || disk.rootExists;
          },
        }
      : {}),
  };
}

async function linked(disk: Disk, withExists = true) {
  const watcher = new TauriLocalFolderWatcher({
    storage: new TauriSqliteStorage(memoryTauriDb()),
    bridge: bridge(disk, withExists),
  });
  const picked = await watcher.pickFolder();
  if (!picked) throw new Error('not linked');
  return { watcher, id: picked.id };
}

async function failure(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (err) {
    return err;
  }
  throw new Error('expected a failure');
}

function expectPermissionDenied(err: unknown): void {
  expect(isSyncTransportError(err) && err.code).toBe('PERMISSION_DENIED');
  expect((err as Error).message).toBe(
    'Permission needed to access "Notes". Click Reconnect Folder.',
  );
}

describe('a linked desktop folder that can no longer be reached', () => {
  it('a lost fs scope ("forbidden path") is PERMISSION_DENIED on read, list and write', async () => {
    const disk: Disk = { rootExists: true, failWith: 'forbidden path: /notes/words.csv' };
    const { watcher, id } = await linked(disk, false);
    expectPermissionDenied(await failure(watcher.readFileBytes(id, 'words.csv')));
    expectPermissionDenied(await failure(watcher.listFolderFiles(id)));
    expectPermissionDenied(await failure(watcher.writeFileText(id, 'words.csv', 'x')));
  });

  it('a folder that is gone is PERMISSION_DENIED', async () => {
    const disk: Disk = {
      rootExists: false,
      failWith: 'failed to open file: No such file or directory (os error 2)',
    };
    const { watcher, id } = await linked(disk);
    expectPermissionDenied(await failure(watcher.readFileBytes(id, 'words.csv')));
    expectPermissionDenied(await failure(watcher.listFolderFiles(id)));
  });

  it('a folder whose existence check is itself refused is PERMISSION_DENIED', async () => {
    const disk: Disk = {
      rootExists: true,
      failWith: new Error('Access is denied. (os error 5)'),
      existsRefused: true,
    };
    const { watcher, id } = await linked(disk);
    expectPermissionDenied(await failure(watcher.readFileBytes(id, 'words.csv')));
  });
});

describe('one file failing in a folder that is still there', () => {
  it('keeps its own error, so the scan names that file and goes on', async () => {
    const locked = new Error('The process cannot access the file (os error 32)');
    const { watcher, id } = await linked({ rootExists: true, failWith: locked });
    expect(await failure(watcher.readFileBytes(id, 'words.csv'))).toBe(locked);
  });

  it('keeps the size cap rejection', async () => {
    const tooLarge = Object.assign(new Error('File exceeds 10 bytes'), { code: 'TOO_LARGE' });
    const { watcher, id } = await linked({ rootExists: true, failWith: tooLarge });
    expect(await failure(watcher.readFileBytes(id, 'words.csv', 10))).toBe(tooLarge);
  });

  it('without pathExists, only a lost scope counts as the whole folder', async () => {
    const missing = 'failed to open file: No such file or directory (os error 2)';
    const { watcher, id } = await linked({ rootExists: false, failWith: missing }, false);
    expect(await failure(watcher.readFileBytes(id, 'words.csv'))).toBe(missing);
  });
});
