// @vitest-environment happy-dom
import { SyncTransportError } from '@flash/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DevChannelSyncTransport, InMemorySyncTransport } from '../src/sync/in-memory-transport.ts';

const bytes = (...values: number[]) => new Uint8Array(values);

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SyncTransportError);
    return (error as SyncTransportError).code;
  }
  return undefined;
}

describe('InMemorySyncTransport', () => {
  it('lists by prefix in path order, with sizes', async () => {
    const t = new InMemorySyncTransport();
    await t.write('ops/b', bytes(1, 2, 3));
    await t.write('ops/a', bytes(1));
    await t.write('meta/x', bytes(9));
    const listed = await t.list('ops/');
    expect(listed.map((f) => [f.path, f.size])).toEqual([
      ['ops/a', 1],
      ['ops/b', 3],
    ]);
  });

  it('stores and returns copies, not the caller’s buffers', async () => {
    const t = new InMemorySyncTransport();
    const data = bytes(1, 2);
    await t.write('f', data);
    data[0] = 99;
    const read = await t.read('f');
    expect([...read]).toEqual([1, 2]);
    read[1] = 77;
    expect([...(await t.read('f'))]).toEqual([1, 2]);
  });

  it('reports missing files and refuses ifAbsent overwrites', async () => {
    const t = new InMemorySyncTransport();
    expect(await codeOf(t.read('nope'))).toBe('NOT_FOUND');
    await t.write('f', bytes(1), { ifAbsent: true });
    expect(await codeOf(t.write('f', bytes(2), { ifAbsent: true }))).toBe('ALREADY_EXISTS');
    await t.write('f', bytes(3));
    expect([...(await t.read('f'))]).toEqual([3]);
  });
});

describe('DevChannelSyncTransport', () => {
  const open: DevChannelSyncTransport[] = [];
  const make = (namespace?: string) => {
    const t = new DevChannelSyncTransport(namespace);
    open.push(t);
    return t;
  };

  afterEach(() => {
    for (const t of open.splice(0)) t.close();
    localStorage.clear();
    vi.useRealTimers();
  });

  it('round-trips bytes through localStorage under its namespace', async () => {
    const t = make('ns-a');
    await t.write('ops/dev-1/0001', bytes(0, 255, 7, 128));
    expect(localStorage.getItem('ns-a:ops/dev-1/0001')).toContain('"b64"');
    expect([...(await t.read('ops/dev-1/0001'))]).toEqual([0, 255, 7, 128]);
    // Another namespace does not see it.
    expect(await codeOf(make('ns-b').read('ops/dev-1/0001'))).toBe('NOT_FOUND');
  });

  it('lists its own entries by prefix, sorted, and skips malformed ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_700_000_000_000);
    const t = make('ns');
    await t.write('ops/b', bytes(1, 2, 3));
    await t.write('ops/a', bytes(1, 2, 3, 4, 5, 6));
    await t.write('meta/x', bytes(1));
    localStorage.setItem('ns:ops/broken', '{not json');
    localStorage.setItem('ns:ops/empty', '');
    localStorage.setItem('other:ops/c', JSON.stringify({ b64: 'AA==', updatedAt: 1 }));
    const listed = await t.list('ops/');
    expect(listed).toEqual([
      { path: 'ops/a', size: 6, updatedAt: 1_700_000_000_000 },
      { path: 'ops/b', size: 3, updatedAt: 1_700_000_000_000 },
    ]);
  });

  it('refuses an ifAbsent write over an existing file', async () => {
    const t = make('ns');
    await t.write('f', bytes(1), { ifAbsent: true });
    expect(await codeOf(t.write('f', bytes(2), { ifAbsent: true }))).toBe('ALREADY_EXISTS');
    expect([...(await t.read('f'))]).toEqual([1]);
  });

  it('tells other tabs on the same namespace which path was written', async () => {
    const writer = make('ns-shared');
    const reader = make('ns-shared');
    const seen: string[] = [];
    const unsubscribe = reader.subscribe((path) => seen.push(path));
    const arrived = new Promise<void>((resolve) => {
      reader.subscribe(() => resolve());
    });
    await writer.write('ops/x', bytes(1));
    await arrived;
    expect(seen).toEqual(['ops/x']);

    unsubscribe();
    const again = new Promise<void>((resolve) => {
      reader.subscribe(() => resolve());
    });
    await writer.write('ops/y', bytes(2));
    await again;
    expect(seen).toEqual(['ops/x']);
  });

  it('ignores channel messages that are not write notices', async () => {
    const reader = make('ns-noise');
    const seen: string[] = [];
    // One sender's messages reach the reader in order, so the last (valid) notice arriving means
    // the noise before it was already handled.
    const done = new Promise<void>((resolve) => {
      reader.subscribe((path) => {
        seen.push(path);
        if (path === 'ops/end') resolve();
      });
    });
    const sender = new BroadcastChannel('ns-noise');
    sender.postMessage(null);
    sender.postMessage({ type: 'delete', path: 'ops/x' });
    sender.postMessage({ type: 'write', path: 42 });
    sender.postMessage({ type: 'write', path: 'ops/end' });
    await done;
    sender.close();
    expect(seen).toEqual(['ops/end']);
  });
});
