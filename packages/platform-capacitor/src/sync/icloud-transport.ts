import {
  assertSyncReadSize,
  hasTraversalSegment,
  openSyncChunkStream,
  syncReadCap,
  SyncReadTooLargeError,
  SyncTransportError,
  type SyncTransportErrorCode,
} from '@flash/core';
import type { SyncFileInfo, SyncTransport } from '@flash/platform';

/**
 * File I/O inside the app's iCloud container. The iOS implementation is the local Swift plugin
 * `apps/mobile/ios/App/App/ICloudDocumentsPlugin.swift`, adapted in `../native/plugins.ts`.
 * Failures should carry a `code` of `NOT_FOUND`, `ALREADY_EXISTS`, `AUTH_REQUIRED`, `NETWORK` or
 * (`readFile` over `maxBytes`) `TOO_LARGE`.
 */
export interface ICloudDocumentPlugin {
  /** False when the user is signed out of iCloud or iCloud Drive is off for the app. */
  isAvailable?(): Promise<boolean>;
  listFiles(opts: {
    prefix: string;
  }): Promise<Array<{ path: string; size: number; updatedAt?: number }>>;
  /** Over `maxBytes`, should fail with code `TOO_LARGE` without reading the file. */
  readFile(opts: { path: string; maxBytes?: number }): Promise<Uint8Array>;
  /**
   * Up to `length` bytes from `offset`; fewer than `length` means the file ended. Downloads the
   * file first if needed and, like `readFile`, fails with code `TOO_LARGE` over `maxBytes`
   * without reading. Without it, `readStream` reads the whole file in one call.
   */
  readFileChunk?(opts: {
    path: string;
    offset: number;
    length: number;
    maxBytes?: number;
  }): Promise<Uint8Array>;
  /** With `ifAbsent`, must fail with code `ALREADY_EXISTS` when the file is already there. */
  writeFile(opts: { path: string; data: Uint8Array; ifAbsent?: boolean }): Promise<void>;
}

const PASSTHROUGH_CODES = new Set<SyncTransportErrorCode>([
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'AUTH_REQUIRED',
  'PERMISSION_DENIED',
  'NETWORK',
]);

/** Turns a plugin rejection (Capacitor puts the native `code` on the error) into a `SyncTransportError`. */
function toSyncError(err: unknown): unknown {
  if (err instanceof SyncTransportError) return err;
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && PASSTHROUGH_CODES.has(code as SyncTransportErrorCode)) {
    const message = err instanceof Error ? err.message : String(code);
    return new SyncTransportError(code as SyncTransportErrorCode, message);
  }
  return err;
}

/** {@link toSyncError} for a read, with the plugin's `TOO_LARGE` as `SyncReadTooLargeError`. */
function toReadError(path: string, err: unknown): unknown {
  if ((err as { code?: unknown } | null)?.code === 'TOO_LARGE') {
    const { kind, maxBytes } = syncReadCap(path);
    return new SyncReadTooLargeError('iCloud Drive', path, kind, maxBytes);
  }
  return toSyncError(err);
}

async function* singleChunk(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.byteLength > 0) yield bytes;
}

function validateRelativeSyncPath(path: string): string {
  const clean = path.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || hasTraversalSegment(clean)) {
    throw new Error(`Unsafe iCloud Drive sync path "${path}".`);
  }
  return clean;
}

/**
 * Optional zero-login iCloud Drive `SyncTransport` for iOS Capacitor users (§4.3, §15 Phase 8).
 */
export class ICloudDriveSyncTransport implements SyncTransport {
  private readonly plugin: ICloudDocumentPlugin;

  constructor(plugin: ICloudDocumentPlugin) {
    this.plugin = plugin;
  }

  async list(prefix: string): Promise<SyncFileInfo[]> {
    const clean = validateRelativeSyncPath(prefix.replace(/\/+$/, '') || 'sync');
    const files = await this.plugin.listFiles({ prefix: clean }).catch((err: unknown) => {
      throw toSyncError(err);
    });
    return files
      .map((f) => ({
        path: f.path.replace(/^\/+/, ''),
        size: f.size,
        ...(f.updatedAt !== undefined ? { updatedAt: f.updatedAt } : {}),
      }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  async read(path: string): Promise<Uint8Array> {
    const clean = validateRelativeSyncPath(path);
    const { maxBytes } = syncReadCap(clean);
    const bytes = await this.plugin.readFile({ path: clean, maxBytes }).catch((err: unknown) => {
      throw toReadError(clean, err);
    });
    // An older native plugin ignores `maxBytes`; still keep an oversized file from the engine.
    assertSyncReadSize('iCloud Drive', clean, bytes.byteLength);
    return bytes;
  }

  /** The file in chunks from `readFileChunk`, under the same cap as {@link read}. */
  async readStream(path: string): Promise<AsyncIterable<Uint8Array>> {
    const clean = validateRelativeSyncPath(path);
    const readFileChunk = this.plugin.readFileChunk?.bind(this.plugin);
    if (!readFileChunk) return singleChunk(await this.read(clean));
    const { maxBytes } = syncReadCap(clean);
    return openSyncChunkStream('iCloud Drive', clean, (offset, length) =>
      readFileChunk({ path: clean, offset, length, maxBytes }).catch((err: unknown) => {
        throw toReadError(clean, err);
      }),
    );
  }

  async write(path: string, data: Uint8Array, opts?: { ifAbsent?: boolean }): Promise<void> {
    await this.plugin
      .writeFile({
        path: validateRelativeSyncPath(path),
        data,
        ...(opts?.ifAbsent !== undefined ? { ifAbsent: opts.ifAbsent } : {}),
      })
      .catch((err: unknown) => {
        throw toSyncError(err);
      });
  }
}
