// @vitest-environment happy-dom
// A cloze card's front speaks the sentence with its blank left out (never the answer or the hint);
// the back, on reveal and from the speaker button, speaks the whole sentence. Japanese speaks the
// ruby readings.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
} from '@flash/core';
import type { DeviceSpeechPlayer } from '@flash/platform';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { ONBOARDING_KV_KEY } from '../src/onboarding/onboardingState.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const T0 = Date.UTC(2026, 4, 1, 9, 0, 0);
const DECK = 'deck-cloze-speech';

const SENTENCE = '私は{{c1::学生[がくせい]::student}}です';

function deckEvents(text: string): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  return [
    f.create('PreferencesChanged', { preferences: { auto_play_audio: true } }, T0),
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'Cloze',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.CLOZE,
        language: 'ja',
        created_at: T0,
      },
      T0,
    ),
    f.create(
      'NoteUpserted',
      {
        note_id: deriveNoteId(DECK, 'n0'),
        deck_id: DECK,
        source_key: 'n0',
        fields: { text, meaning: 'I am a student' },
        tags: [],
        created_order: 0,
      },
      T0 + 1,
    ),
  ];
}

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

async function mountDeck(
  speak: DeviceSpeechPlayer['speak'],
  text: string = SENTENCE,
): Promise<Mounted> {
  const storage = createMemoryStorage();
  storage.kv.set(ONBOARDING_KV_KEY, { status: 'completed', at: T0, syncPrompt: 'dismissed' });
  const deviceSpeech: DeviceSpeechPlayer = {
    isAvailable: () => true,
    listVoices: () => [{ name: 'ja voice', lang: 'ja-JP', localService: true }],
    onVoicesChanged: () => () => {},
    speak,
    stop: () => {},
  };
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    platform: createTestPlatform(storage, { deviceSpeech }),
    initialEvents: deckEvents(text),
  });
  const m = mounted;
  await act(async () => m.app().setActiveDeckId(DECK));
  await flush();
  return m;
}

async function press(m: Mounted, testId: string): Promise<void> {
  const el = byTestId(m, testId);
  if (!el) throw new Error(`no ${testId}`);
  await click(el);
  await flush();
}

describe('cloze card speech', () => {
  it('speaks a blank on the front and the whole sentence on the back', async () => {
    const speak = vi.fn<DeviceSpeechPlayer['speak']>((_text, lang) => ({ status: 'spoken', lang }));
    const m = await mountDeck(speak);
    await vi.waitFor(() => expect(speak).toHaveBeenCalled());

    const spoken = () => speak.mock.calls.map(([text]) => text);
    for (const text of spoken()) {
      expect(text).toBe('私は です');
      expect(text).not.toMatch(/学生|がくせい|student/);
    }

    // The speaker button on the front speaks the front too.
    await press(m, 'study-audio-play');
    expect(spoken().at(-1)).toBe('私は です');

    // The reveal speaks the whole sentence, with the reading for the ruby.
    await press(m, 'reveal-button');
    expect(spoken().at(-1)).toBe('私はがくせいです');

    await press(m, 'study-audio-play');
    expect(spoken().at(-1)).toBe('私はがくせいです');
  }, 30_000);

  it('hides the speaker on a front with nothing left to speak, and shows it on the back', async () => {
    const speak = vi.fn<DeviceSpeechPlayer['speak']>((_text, lang) => ({ status: 'spoken', lang }));
    const m = await mountDeck(speak, '{{c1::学生[がくせい]::student}}');
    await vi.waitFor(() => expect(byTestId(m, 'reveal-button')).toBeTruthy());

    // The whole speakable text sits inside the deletion: the front has nothing to speak.
    expect(byTestId(m, 'study-audio-play')).toBeNull();
    expect(speak).not.toHaveBeenCalled();

    await press(m, 'reveal-button');
    expect(byTestId(m, 'study-audio-play')).toBeTruthy();
    await press(m, 'study-audio-play');
    expect(speak.mock.calls.at(-1)?.[0]).toBe('がくせい');
  }, 30_000);
});
