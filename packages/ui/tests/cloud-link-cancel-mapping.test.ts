// Cancel on the archive preview while relinking an already linked cloud file, and the column
// mapping on its row (follow-ups, "Left over from wave 1 (#184)"). Only package pulls ask before
// archiving, and the Drive link panel sends no mapping for a `.flashpkg`, so the mapping case
// calls the linker directly: the row is a package, the call carries a mapping.
import { describe, expect, it, vi } from 'vitest';
import {
  linkGoogleDriveFile,
  refreshSingleGoogleDriveFileSource,
} from '../src/sources/googleDriveFileSource.ts';
import { loadSourcesRegistry } from '../src/sources/sourceRunner.ts';
import { buildFlashpkg, setupDrive } from './helpers/drive-sources.ts';

const PKG_MIME = 'application/octet-stream';
const PKG_FILE = { id: 'pkg-1', name: 'pack.flashpkg', mimeType: PKG_MIME };
const COLUMN_MAP = [
  { header: 'word', target: 'field:word' },
  { header: 'definition', target: 'field:meaning' },
];

/**
 * A linked `.flashpkg` whose file in Drive now drops a note, so linking it again asks first. The
 * returned context answers Cancel.
 */
async function linkedPackageWithPendingArchive() {
  const { drive, ctx, state, emitted } = setupDrive();
  const put = (version: string, words: Array<[string, string]>) =>
    drive.put(PKG_FILE.id, PKG_FILE.name, PKG_MIME, buildFlashpkg(version, words));
  put('1.0.0', [
    ['물', 'water'],
    ['불', 'fire'],
  ]);
  const confirmArchive = vi.fn(async () => false);
  const asking = { ...ctx, confirmArchive };
  await linkGoogleDriveFile(PKG_FILE, asking);
  put('2.0.0', [['물', 'water']]);
  const savedRow = async () =>
    (await loadSourcesRegistry(ctx.platform, state)).googleDriveFiles?.[0];
  return { ctx: asking, emitted, confirmArchive, savedRow };
}

describe('Cancel on the archive preview while relinking a package', () => {
  it('keeps a mapping chosen for that link marked unsaved, and the row as it was', async () => {
    const { ctx, emitted, confirmArchive, savedRow } = await linkedPackageWithPendingArchive();
    const before = await savedRow();
    expect(before).toMatchObject({ lastStatus: 'synced', version: '1.0.0' });
    expect(before?.columnMap).toBeUndefined();
    expect(before?.columnMapUnsaved).toBeUndefined();
    const written = emitted.length;

    await expect(linkGoogleDriveFile(PKG_FILE, ctx, { columnMap: COLUMN_MAP })).rejects.toThrow(
      /you cancelled the update of "Drive Pack"/,
    );

    expect(confirmArchive).toHaveBeenCalledTimes(1);
    expect(emitted).toHaveLength(written);
    // Saved to this device's registry, not only set on the object in memory.
    expect(await savedRow()).toEqual({ ...before, columnMap: COLUMN_MAP, columnMapUnsaved: true });
  });

  it('leaves the saved row unchanged when the link carried no mapping (what the panel sends)', async () => {
    const { ctx, emitted, confirmArchive, savedRow } = await linkedPackageWithPendingArchive();
    const before = await savedRow();
    const written = emitted.length;

    await expect(linkGoogleDriveFile(PKG_FILE, ctx)).rejects.toThrow(/you cancelled/);

    expect(confirmArchive).toHaveBeenCalledTimes(1);
    expect(emitted).toHaveLength(written);
    expect(await savedRow()).toEqual(before);
  });
});

describe('A package row carrying columnMapUnsaved', () => {
  it('has the flag cleared by a pull, so the next refresh skips the download', async () => {
    const { drive, ctx } = setupDrive();
    const put = (version: string) =>
      drive.put(PKG_FILE.id, PKG_FILE.name, PKG_MIME, buildFlashpkg(version, [['물', 'water']]));
    put('1.0.0');
    const { source } = await linkGoogleDriveFile(PKG_FILE, ctx);
    // What a cancelled relink with a mapping leaves behind (see the first describe).
    source.columnMapUnsaved = true;
    put('2.0.0');

    await refreshSingleGoogleDriveFileSource(source, ctx);
    expect(source).toMatchObject({ version: '2.0.0' });
    expect(source.columnMapUnsaved).toBeUndefined();

    const downloads = drive.downloads();
    await refreshSingleGoogleDriveFileSource(source, ctx);
    expect(drive.downloads()).toBe(downloads);
  });
});
