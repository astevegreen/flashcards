// @vitest-environment happy-dom
// `canPlayAnyAudio` (Listen mode's gate) counts a saved cloud TTS key only on a platform that can
// build the provider (follow-ups #147): without `createTtsProvider` the key speaks nothing.
import type { PlatformServices, TtsProvider } from '@flash/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TTS_CONFIG_KV_KEY } from '../src/state/useAudioController.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
});

const provider: TtsProvider = {
  id: 'google',
  resolveVoiceId: (lang) => `google:${lang}`,
  synthesize: async () => ({
    bytes: new Uint8Array([1]),
    mime: 'audio/mpeg',
    ext: 'mp3',
    voiceId: 'google:ko',
  }),
};

/** Mounts the app with a saved cloud key, online, and no device speech or clips. */
async function canPlay(services: Partial<PlatformServices>): Promise<boolean> {
  vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
  const storage = createMemoryStorage();
  storage.kv.set(TTS_CONFIG_KV_KEY, { provider: 'google', apiKey: 'test-key' });
  mounted = await mountWithApp(null, { platform: createTestPlatform(storage, services) });
  const m = mounted;
  await vi.waitFor(async () => {
    await flush(1);
    expect(m.app().audio.ttsConfigLoaded).toBe(true);
  });
  return m.app().audio.canPlayAnyAudio({
    rawText: '한국',
    normalizedText: '한국',
    lang: 'ko',
    bcp47Lang: 'ko-KR',
  });
}

describe('canPlayAnyAudio with a saved cloud key', () => {
  it('can play when the platform builds the provider', async () => {
    expect(await canPlay({ createTtsProvider: async () => provider })).toBe(true);
  });

  it('cannot play when the platform has no createTtsProvider', async () => {
    expect(await canPlay({})).toBe(false);
  });
});
