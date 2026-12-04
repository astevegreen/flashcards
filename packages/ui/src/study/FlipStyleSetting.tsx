import { useState } from 'react';
import { FLIP_STYLE_KEY, readFlipStyle } from './revealSteps.ts';

const FLIP_STYLES = [
  {
    value: 'below',
    label: 'Add below',
    description: 'Each tap adds the next part of the answer under what you already see.',
  },
  {
    value: 'turn',
    label: 'Turn the card',
    description: 'Each tap shows the next side on its own; the last tap shows every side together.',
  },
] as const;

export function storeFlipStyle(style: 'below' | 'turn'): void {
  try {
    if (style === 'turn') globalThis.localStorage?.setItem(FLIP_STYLE_KEY, 'turn');
    else globalThis.localStorage?.removeItem(FLIP_STYLE_KEY);
  } catch {
    // Storage blocked (private mode): Study keeps adding below.
  }
}

/** Settings › Study Preferences: how a tap moves through a card's sides (kept on this device only). */
export function FlipStyleSetting() {
  const [style, setStyle] = useState(readFlipStyle);
  return (
    <fieldset data-testid="flip-style-setting" className="flex flex-col gap-2 text-sm">
      <legend className="font-medium">When you flip a card</legend>
      <div className="text-xs text-[var(--muted)]">
        For cards that show their answer in parts. Saved on this device only.
      </div>
      {FLIP_STYLES.map(({ value, label, description }) => (
        <label key={value} className="flex items-start gap-3">
          <input
            type="radio"
            name="flip-style"
            value={value}
            data-testid={`flip-style-${value}`}
            checked={style === value}
            onChange={() => {
              storeFlipStyle(value);
              setStyle(value);
            }}
            className="mt-1 h-4 w-4 shrink-0"
          />
          <span className="min-w-0">
            <span className="block">{label}</span>
            <span className="block text-xs text-[var(--muted)]">{description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
