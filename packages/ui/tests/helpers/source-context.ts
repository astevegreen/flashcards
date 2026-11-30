// What the linked cloud-file source tests share: an in-memory key-value store and the context a
// source run takes.
import {
  applyEvents,
  createEmptyState,
  createEventFactory,
  createHlcState,
  type KnownEvent,
} from '@flash/core';
import type { PlatformServices, Storage } from '@flash/platform';

export function memoryStorage(): Storage {
  const kv = new Map<string, unknown>();
  return {
    getKv: <T = unknown>(k: string) => Promise.resolve(kv.get(k) as T | undefined),
    setKv: (k: string, v: unknown) => {
      kv.set(k, structuredClone(v));
      return Promise.resolve();
    },
    deleteKv: (k: string) => {
      kv.delete(k);
      return Promise.resolve();
    },
    putMedia: () => Promise.resolve(),
  } as unknown as Storage;
}

/**
 * An empty collection on `deviceId` and the run context over it. `provider` is the cloud
 * provider's part of the platform; every `.xlsx` this platform parses holds one word.
 */
export function sourceContext(
  deviceId: string,
  provider: Record<string, unknown>,
  options: { canParseXlsx?: boolean } = {},
) {
  const state = createEmptyState();
  const factory = createEventFactory(deviceId, 0, createHlcState(deviceId, 1000));
  const emitted: KnownEvent[] = [];
  const platform = {
    storage: memoryStorage(),
    ...provider,
    getLocalFolderSources: () =>
      Promise.resolve({
        canParseXlsx: () => options.canParseXlsx !== false,
        parseXlsxBytes: () =>
          Promise.resolve([
            ['word', 'definition'],
            ['달', 'moon'],
          ]),
      }),
  } as unknown as PlatformServices;
  const ctx = {
    platform,
    getState: () => state,
    getEventFactory: () => factory,
    emitEvents: (events: readonly KnownEvent[]) => {
      emitted.push(...events);
      applyEvents(state, events);
    },
  };
  return { ctx, state, emitted };
}
