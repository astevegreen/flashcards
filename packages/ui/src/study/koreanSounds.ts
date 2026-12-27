export const HIDE_KOREAN_SOUNDS_KEY = 'flash.hideKoreanSounds';

/** Whether Korean starter cards show the word's sound in English letters: on unless turned off. */
export function readKoreanSounds(): boolean {
  try {
    return globalThis.localStorage?.getItem(HIDE_KOREAN_SOUNDS_KEY) !== '1';
  } catch {
    return true;
  }
}
