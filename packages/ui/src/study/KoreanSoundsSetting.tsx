import { useState } from 'react';
import { HIDE_KOREAN_SOUNDS_KEY, readKoreanSounds } from './koreanSounds.ts';

function storeKoreanSounds(show: boolean): void {
  try {
    if (show) globalThis.localStorage?.removeItem(HIDE_KOREAN_SOUNDS_KEY);
    else globalThis.localStorage?.setItem(HIDE_KOREAN_SOUNDS_KEY, '1');
  } catch {
    // Storage blocked (private mode): Study keeps showing the sounds.
  }
}

/** Settings toggle for the sound line on Korean starter cards (kept on this device only). */
export function KoreanSoundsSetting() {
  const [show, setShow] = useState(readKoreanSounds);
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <div className="min-w-0">
        <div className="font-medium">Korean sounds in English letters</div>
        <div className="text-xs text-[var(--muted)]">
          Shows how each word in the Korean starter deck is said, such as “saram” for 사람, with the
          answer. Saved on this device only.
        </div>
      </div>
      <input
        type="checkbox"
        data-testid="korean-sounds-toggle"
        checked={show}
        onChange={(e) => {
          storeKoreanSounds(e.target.checked);
          setShow(e.target.checked);
        }}
        className="h-4 w-4"
      />
    </label>
  );
}
