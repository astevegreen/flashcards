/** The `FileHandle` slice of `@tauri-apps/plugin-fs` that a chunked read uses. */
export interface TauriReadHandle {
  /** `whence` is `SeekMode`; only `SeekMode.Start` (0) is used. */
  seek(offset: number, whence: number): Promise<number>;
  /** Bytes read into `buffer`, or `null` at the end of the file. */
  read(buffer: Uint8Array): Promise<number | null>;
  close(): Promise<void>;
}

/** The slice of `@tauri-apps/plugin-fs` that {@link readTauriFileChunk} uses. */
export interface TauriChunkFsDeps {
  open(path: string, opts: { read: true }): Promise<TauriReadHandle>;
  stat(path: string): Promise<{ size: number }>;
}

/** `SeekMode.Start` in `@tauri-apps/plugin-fs`. */
const SEEK_START = 0;

/**
 * Up to `length` bytes of `absPath` from `offset`; fewer means the file ended. Over `maxBytes`
 * it rejects before opening the file, with `code: 'TOO_LARGE'` and the file's `size`, as
 * `readFileBytes` does.
 */
export async function readTauriFileChunk(
  deps: TauriChunkFsDeps,
  absPath: string,
  offset: number,
  length: number,
  maxBytes?: number,
): Promise<Uint8Array> {
  if (maxBytes !== undefined) {
    const { size } = await deps.stat(absPath);
    if (size > maxBytes) {
      throw Object.assign(new Error(`File exceeds ${maxBytes} bytes: ${absPath}`), {
        code: 'TOO_LARGE',
        size,
      });
    }
  }
  const handle = await deps.open(absPath, { read: true });
  try {
    if (offset > 0) await handle.seek(offset, SEEK_START);
    const buffer = new Uint8Array(length);
    let filled = 0;
    while (filled < length) {
      // One native read at a time, in order; a read may return fewer bytes than asked.
      const n = await handle.read(buffer.subarray(filled)); // NOSONAR (S9382)
      if (!n) break;
      filled += n;
    }
    return filled === length ? buffer : buffer.slice(0, filled);
  } finally {
    await handle.close();
  }
}
