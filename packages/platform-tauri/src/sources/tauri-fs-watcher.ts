import {
  assertSyncReadSize,
  hasTraversalSegment,
  openSyncChunkStream,
  syncReadCap,
  SyncReadTooLargeError,
  SyncTransportError,
} from '@flash/core';
import type {
  LocalFolderSourcesAdapter,
  ScannedLocalFileDescriptor,
  Storage,
  SyncFileInfo,
  SyncTransport,
} from '@flash/platform';
import {
  readXlsxFirstSheet,
  readXlsxWorkbook,
  type XlsxWorkbookSheet,
} from '@flash/platform-web/xlsx';

export interface TauriFsDirEntry {
  relativePath: string;
  name: string;
  size: number;
  lastModified: number;
}

export interface TauriFsBridge {
  pickDirectory(): Promise<{ path: string; name: string } | null>;
  listDirectoryFiles(rootPath: string): Promise<TauriFsDirEntry[]>;
  /**
   * Over `maxBytes` it should reject without reading, with `code: 'TOO_LARGE'` and the file's
   * `size` on the error.
   */
  readFileBytes(absPath: string, maxBytes?: number): Promise<Uint8Array>;
  /**
   * Up to `length` bytes from `offset`; fewer than `length` means the file ended. Over `maxBytes`
   * it rejects like `readFileBytes`. Without it, `TauriFolderSyncTransport.readStream` reads the
   * whole file in one call.
   */
  readFileChunk?(
    absPath: string,
    offset: number,
    length: number,
    maxBytes?: number,
  ): Promise<Uint8Array>;
  writeFileBytes(absPath: string, data: Uint8Array, opts?: { ifAbsent?: boolean }): Promise<void>;
  moveFile(fromPath: string, toPath: string): Promise<void>;
  /** True when `absPath` exists. Without it, `Inbox/imported/` is listed to find a free name. */
  pathExists?(absPath: string): Promise<boolean>;
  watchDirectory?(rootPath: string, onChange: (changedPaths: string[]) => void): () => void;
}

const REGISTRY_FOLDERS_KEY = 'tauri_linked_folders_v1';

function joinSafeRelative(root: string, rel: string): string {
  const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm || hasTraversalSegment(norm) || /^[a-zA-Z]:/.test(norm)) {
    throw new Error(`Unsafe relative path "${rel}".`);
  }
  const cleanRoot = root.replace(/[/\\]+$/, '');
  return `${cleanRoot}/${norm}`;
}

/** A bridge `TOO_LARGE` rejection as `SyncReadTooLargeError` (with the size); else unchanged. */
function toFolderReadError(path: string, err: unknown): unknown {
  const e = err as { code?: unknown; size?: unknown } | null;
  if (e?.code !== 'TOO_LARGE') return err;
  const { kind, maxBytes } = syncReadCap(path);
  const size = typeof e.size === 'number' ? e.size : undefined;
  return new SyncReadTooLargeError('Desktop folder', path, kind, maxBytes, size);
}

/**
 * tauri-plugin-fs rejects with "forbidden path: …" (a string) when a path is outside the app's
 * allowed scope: the linked folder's scope was lost, so every file in it fails the same way.
 */
function isScopeDenied(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /\bforbidden path\b/i.test(text);
}

type LinkedFolderEntry = { path: string; name: string };

function classifyKind(name: string): ScannedLocalFileDescriptor['kind'] | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.tsv')) return 'tsv';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.md')) return 'md';
  if (lower.endsWith('.flashpkg')) return 'flashpkg';
  return null;
}

function guessMediaMime(ext: string): string | null {
  switch (ext.toLowerCase().replace(/^\./, '')) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'mp3':
      return 'audio/mpeg';
    case 'ogg':
      return 'audio/ogg';
    case 'wav':
      return 'audio/wav';
    case 'm4a':
      return 'audio/mp4';
    default:
      return null;
  }
}

/**
 * Native Tauri desktop filesystem scanner + directory watcher for linked local folders
 * (Google Drive / Dropbox desktop folders) and `Inbox/` auto-import (§3.2, §10.3, §15 Phase 8).
 */
export class TauriLocalFolderWatcher implements LocalFolderSourcesAdapter {
  private readonly bridge?: TauriFsBridge;
  private readonly storage: Storage;

  constructor(options: { storage: Storage; bridge?: TauriFsBridge }) {
    this.storage = options.storage;
    if (options.bridge) this.bridge = options.bridge;
  }

  isSupported(): boolean {
    return Boolean(this.bridge);
  }

  private async getFolders(): Promise<Record<string, { path: string; name: string }>> {
    return (
      (await this.storage.getKv<Record<string, { path: string; name: string }>>(
        REGISTRY_FOLDERS_KEY,
      )) ?? {}
    );
  }

  async pickFolder(): Promise<{ id: string; name: string } | null> {
    if (!this.bridge) return null;
    const picked = await this.bridge.pickDirectory();
    if (!picked) return null;
    const id = `tauri-folder:${picked.path}`;
    const map = await this.getFolders();
    map[id] = { path: picked.path, name: picked.name };
    await this.storage.setKv(REGISTRY_FOLDERS_KEY, map);
    return { id, name: picked.name };
  }

  async removeFolder(folderId: string): Promise<void> {
    const map = await this.getFolders();
    const nextMap = Object.fromEntries(Object.entries(map).filter(([k]) => k !== folderId));
    await this.storage.setKv(REGISTRY_FOLDERS_KEY, nextMap);
  }

  async ensurePermission(folderId: string): Promise<boolean> {
    const map = await this.getFolders();
    return Boolean(this.bridge && map[folderId]);
  }

  async listFolderFiles(folderId: string): Promise<ScannedLocalFileDescriptor[]> {
    if (!this.bridge) return [];
    const map = await this.getFolders();
    const entry = map[folderId];
    if (!entry) return [];

    let raw: TauriFsDirEntry[];
    try {
      raw = await this.bridge.listDirectoryFiles(entry.path);
    } catch (err) {
      throw await this.folderAccessError(entry, err);
    }
    const out: ScannedLocalFileDescriptor[] = [];
    for (const item of raw) {
      const rel = item.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
      const lower = rel.toLowerCase();
      if (lower.startsWith('inbox/imported/') || lower.includes('/.')) continue;
      const kind = classifyKind(item.name);
      if (!kind) continue;
      out.push({
        relativePath: rel,
        name: item.name,
        kind,
        isInbox: lower.startsWith('inbox/') && !lower.slice('inbox/'.length).includes('/'),
        size: item.size,
        lastModified: item.lastModified,
      });
    }
    return out.sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
  }

  async readFileBytes(
    folderId: string,
    relativePath: string,
    maxBytes?: number,
  ): Promise<Uint8Array> {
    if (!this.bridge) throw new Error('Tauri filesystem bridge unavailable.');
    const map = await this.getFolders();
    const entry = map[folderId];
    if (!entry) throw new Error(`Unknown folder "${folderId}".`);
    const absPath = joinSafeRelative(entry.path, relativePath);
    try {
      return await this.bridge.readFileBytes(absPath, maxBytes);
    } catch (err) {
      throw await this.folderAccessError(entry, err);
    }
  }

  /**
   * A failure that means the whole linked folder can't be reached (its fs scope was lost, or the
   * folder is gone or unreadable), as the web adapter's `PERMISSION_DENIED`: a scan then stops
   * with one "Permission needed" row instead of failing each file. Any other failure (one locked
   * or missing file, a file over the size cap) is returned unchanged.
   */
  private async folderAccessError(entry: LinkedFolderEntry, err: unknown): Promise<unknown> {
    if (err instanceof SyncTransportError) return err;
    let lost = isScopeDenied(err);
    if (!lost && this.bridge?.pathExists) {
      lost = !(await this.bridge.pathExists(entry.path).catch(() => false));
    }
    if (!lost) return err;
    return new SyncTransportError(
      'PERMISSION_DENIED',
      `Permission needed to access "${entry.name}". Click Reconnect Folder.`,
    );
  }

  /** The web reader, which the desktop webview runs as-is; loaded on first use (§8). */
  async parseXlsxBytes(bytes: Uint8Array): Promise<string[][]> {
    return readXlsxFirstSheet(bytes);
  }

  /** Every sheet, so a linked workbook gives one deck per sheet (owner, 8 Dec 2026). */
  async parseXlsxSheets(bytes: Uint8Array): Promise<XlsxWorkbookSheet[]> {
    return readXlsxWorkbook(bytes);
  }

  async readRelativeMedia(
    folderId: string,
    baseFileRelativePath: string,
    mediaRelativePath: string,
  ): Promise<{ bytes: Uint8Array; mime: string; ext: string } | null> {
    const cleanRel = mediaRelativePath.trim().replace(/\\/g, '/');
    if (!cleanRel || hasTraversalSegment(cleanRel) || /^[a-zA-Z]+:/.test(cleanRel)) return null;
    const baseParts = baseFileRelativePath.replace(/\\/g, '/').split('/');
    baseParts.pop();
    const joined = [...baseParts, cleanRel].filter(Boolean).join('/');
    const dot = cleanRel.lastIndexOf('.');
    const ext = dot >= 0 ? cleanRel.slice(dot + 1).toLowerCase() : '';
    const mime = guessMediaMime(ext);
    if (!mime) return null;
    try {
      const bytes = await this.readFileBytes(folderId, joined, 25 * 1024 * 1024);
      return { bytes, mime, ext };
    } catch {
      return null;
    }
  }

  async writeFileText(folderId: string, relativePath: string, text: string): Promise<void> {
    if (!this.bridge) throw new Error('Tauri filesystem bridge unavailable.');
    const map = await this.getFolders();
    const entry = map[folderId];
    if (!entry) throw new Error(`Unknown folder "${folderId}".`);
    try {
      await this.bridge.writeFileBytes(
        joinSafeRelative(entry.path, relativePath),
        new TextEncoder().encode(text),
      );
    } catch (err) {
      throw await this.folderAccessError(entry, err);
    }
  }

  async moveInboxFileToImported(folderId: string, fileName: string): Promise<boolean> {
    if (!this.bridge) return false;
    const map = await this.getFolders();
    const entry = map[folderId];
    if (!entry) return false;
    const cleanName = fileName.replace(/^Inbox\//i, '');
    const destName = await this.freeImportedName(entry.path, cleanName);
    if (!destName) return false;
    await this.bridge.moveFile(
      joinSafeRelative(entry.path, `Inbox/${cleanName}`),
      joinSafeRelative(entry.path, `Inbox/imported/${destName}`),
    );
    return true;
  }

  /**
   * A name in `Inbox/imported/` that no earlier import uses (N8): `name.csv`, then `name-1.csv`,
   * `name-2.csv`, … as the web Local Folder adapter does. `undefined` after 99 tries.
   */
  private async freeImportedName(root: string, fileName: string): Promise<string | undefined> {
    const bridge = this.bridge;
    if (!bridge) return undefined;
    let taken: (name: string) => Promise<boolean>;
    if (bridge.pathExists) {
      const pathExists = bridge.pathExists.bind(bridge);
      taken = (name) => pathExists(joinSafeRelative(root, `Inbox/imported/${name}`));
    } else {
      const existing = new Set(
        (await bridge.listDirectoryFiles(root))
          .map((f) => f.relativePath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase())
          .filter((rel) => rel.startsWith('inbox/imported/')),
      );
      taken = async (name) => existing.has(`inbox/imported/${name}`.toLowerCase());
    }
    const dot = fileName.lastIndexOf('.');
    for (let suffix = 0; suffix < 100; suffix++) {
      let candidate = fileName;
      if (suffix > 0) {
        candidate =
          dot > 0
            ? `${fileName.slice(0, dot)}-${suffix}${fileName.slice(dot)}`
            : `${fileName}-${suffix}`;
      }
      if (!(await taken(candidate))) return candidate;
    }
    return undefined;
  }

  async watchFolder(
    folderId: string,
    onChange: (changedPaths: string[]) => void,
  ): Promise<() => void> {
    if (!this.bridge?.watchDirectory) return () => undefined;
    const map = await this.getFolders();
    const entry = map[folderId];
    if (!entry) return () => undefined;
    return this.bridge.watchDirectory(entry.path, onChange);
  }
}

/**
 * Native desktop folder `SyncTransport` for Tauri PC shells (Dropbox/Drive/Syncthing folder sync, §4.3).
 */
export class TauriFolderSyncTransport implements SyncTransport {
  private readonly rootPath: string;
  private readonly bridge: TauriFsBridge;

  constructor(rootPath: string, bridge: TauriFsBridge) {
    this.rootPath = rootPath;
    this.bridge = bridge;
  }

  async list(prefix: string): Promise<SyncFileInfo[]> {
    const cleanPrefix = prefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const entries = await this.bridge.listDirectoryFiles(this.rootPath);
    return entries
      .map((e) => ({
        path: e.relativePath.replace(/\\/g, '/').replace(/^\/+/, ''),
        size: e.size,
        updatedAt: e.lastModified,
      }))
      .filter((e) => !cleanPrefix || e.path.startsWith(`${cleanPrefix}/`) || e.path === cleanPrefix)
      .sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  async read(path: string): Promise<Uint8Array> {
    const { maxBytes } = syncReadCap(path);
    const bytes = await this.bridge
      .readFileBytes(joinSafeRelative(this.rootPath, path), maxBytes)
      .catch((err: unknown) => {
        throw toFolderReadError(path, err);
      });
    // A bridge that ignores `maxBytes`, or a file that grew after its size check.
    assertSyncReadSize('Desktop folder', path, bytes.byteLength);
    return bytes;
  }

  /** The file in chunks from the bridge's `readFileChunk`, under the same cap as {@link read}. */
  async readStream(path: string): Promise<AsyncIterable<Uint8Array>> {
    const readFileChunk = this.bridge.readFileChunk?.bind(this.bridge);
    if (!readFileChunk) {
      const bytes = await this.read(path);
      return (async function* whole() {
        if (bytes.byteLength > 0) yield bytes;
      })();
    }
    const absPath = joinSafeRelative(this.rootPath, path);
    const { maxBytes } = syncReadCap(path);
    return openSyncChunkStream('Desktop folder', path, (offset, length) =>
      readFileChunk(absPath, offset, length, maxBytes).catch((err: unknown) => {
        throw toFolderReadError(path, err);
      }),
    );
  }

  async write(path: string, data: Uint8Array, opts?: { ifAbsent?: boolean }): Promise<void> {
    await this.bridge.writeFileBytes(joinSafeRelative(this.rootPath, path), data, opts);
  }
}
