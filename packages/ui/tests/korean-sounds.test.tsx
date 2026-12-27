// @vitest-environment happy-dom
// Korean starter cards show how the word is said in English letters: with the answer only, on by
// default, off from Settings, and never on a card whose word was changed.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { startOnboardingDeck } from '../src/onboarding/starterDecks.ts';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { FLIP_STYLE_KEY } from '../src/study/revealSteps.ts';
import { KoreanSoundsSetting } from '../src/study/KoreanSoundsSetting.tsx';
import { HIDE_KOREAN_SOUNDS_KEY } from '../src/study/koreanSounds.ts';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';
import { settle } from './helpers/settings-sections.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.removeItem(HIDE_KOREAN_SOUNDS_KEY);
  localStorage.removeItem(FLIP_STYLE_KEY);
});

/** Study on the Korean starter deck: its first card is 것. */
async function mountStarterStudy(): Promise<Mounted> {
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, { initialEvents: [] });
  const m = mounted;
  await act(async () => startOnboardingDeck('starter-ko-core', m.app()));
  await flush();
  expect(byTestId(m, 'front-field-word')?.textContent).toBe('것');
  return m;
}

describe('Korean starter sounds', () => {
  it('shows the sound with the answer, not before, and writes nothing', async () => {
    const m = await mountStarterStudy();
    expect(byTestId(m, 'starter-sound')).toBeNull();
    const before = m.app().state;
    await pressKey(' ');
    const sound = await settle(() => must(byTestId(m, 'starter-sound')));
    expect(sound.textContent).toBe('geot');
    expect(sound.getAttribute('lang')).toBe('ko-Latn');
    expect(m.app().state).toBe(before);
  }, 30_000);

  it('shows it on the turned side too', async () => {
    localStorage.setItem(FLIP_STYLE_KEY, 'turn');
    const m = await mountStarterStudy();
    await pressKey(' ');
    await settle(() => must(byTestId(m, 'starter-sound')));
  }, 30_000);

  it('stays away once turned off in Settings', async () => {
    mounted = await mountWithApp(<KoreanSoundsSetting />, { initialEvents: [] });
    const toggle = must(byTestId<HTMLInputElement>(mounted, 'korean-sounds-toggle'));
    expect(toggle.checked).toBe(true);
    await click(toggle);
    expect(toggle.checked).toBe(false);
    mounted = await teardownMounted(mounted);

    const m = await mountStarterStudy();
    await pressKey(' ');
    await flush(20);
    expect(byTestId(m, 'card-back')).not.toBeNull();
    expect(byTestId(m, 'starter-sound')).toBeNull();
  }, 30_000);

  it('leaves other Korean cards alone', async () => {
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    const deck = must([...m.app().state.decks.values()].find((d) => d.language === 'ko'));
    await act(async () => m.app().setActiveDeckId(deck.id));
    await flush();
    await pressKey(' ');
    await flush(20);
    expect(byTestId(m, 'card-back')).not.toBeNull();
    expect(byTestId(m, 'starter-sound')).toBeNull();
  }, 30_000);
});
