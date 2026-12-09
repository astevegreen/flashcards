import { deriveDeckLanguages, SUPPORTED_LANGUAGES, type Deck, type NoteType } from '@flash/core';
import { useMemo } from 'react';
import { useApp } from '../state/AppContext.tsx';
import { deviceLanguageCode } from '../state/deviceLanguage.ts';
import type { ActiveLanguages } from '../state/useActiveLanguages.ts';

const LANGUAGE_NAMES: Readonly<Record<string, { name: string; native: string }>> = {
  ko: { name: 'Korean', native: '한국어' },
  ja: { name: 'Japanese', native: '日本語' },
  'zh-Hans': { name: 'Mandarin', native: '中文' },
  en: { name: 'English', native: 'English' },
};

/** How many decks keep each language ticked (the same rule as `deriveDeckLanguages`). */
function countDecksByLanguage(
  decks: Iterable<Deck>,
  noteTypes: ReadonlyMap<string, NoteType>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const deck of decks) {
    for (const code of deriveDeckLanguages([deck], noteTypes)) {
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Settings > Languages (UX #2): a tick box per supported language. A ticked language's options
 * show even with no deck in it. The choice is a synced preference (`preferences.languages`, one
 * appended `PreferencesChanged` event per change, last writer wins per language). A language with
 * unarchived decks always counts, so its box is ticked and locked. The locked box is
 * `aria-disabled`, not `disabled`: a greyed-out tick reads as broken, so it looks like the others
 * and says why beside it ("has 3 decks").
 *
 * The device's own language (English on an English phone) is not one being learned, so its row is
 * hidden while it is unticked; once it has decks, or is ticked, it shows (and can be unticked).
 */
export function LanguagesCard({
  active,
  deviceLanguage = deviceLanguageCode(),
}: Readonly<{ active: ActiveLanguages; deviceLanguage?: string | undefined }>) {
  const { state, stateVersion, updatePreferences } = useApp();
  const deckCounts = useMemo(
    () => countDecksByLanguage(state.decks.values(), state.noteTypes),
    // `state` is mutated in place; `stateVersion` marks each change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion],
  );

  return (
    <div
      data-testid="languages-card"
      className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">Languages</h3>
        <p className="text-xs text-[var(--muted)]">
          Ticked languages show their options. A language with decks stays ticked.
        </p>
      </div>
      <ul className="flex flex-col gap-2" aria-label="Languages">
        {SUPPORTED_LANGUAGES.map((code) => {
          const label = LANGUAGE_NAMES[code] ?? { name: code, native: code };
          const decks = deckCounts.get(code) ?? 0;
          const locked = decks > 0;
          const checked = locked || active.languages.includes(code);
          if (code === deviceLanguage && !checked) return null;
          const reasonId = `language-reason-${code}`;
          return (
            <li key={code}>
              <label className="flex min-h-9 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  data-testid={`language-toggle-${code}`}
                  aria-label={label.name}
                  aria-disabled={locked || undefined}
                  aria-describedby={locked ? reasonId : undefined}
                  checked={checked}
                  onChange={(e) => {
                    if (!locked) updatePreferences({ languages: { [code]: e.target.checked } });
                  }}
                  className="h-4 w-4"
                />
                <span className="min-w-0 font-medium">{label.name}</span>
                {label.native !== label.name && (
                  <span lang={code} className="text-xs text-[var(--muted)]">
                    {label.native}
                  </span>
                )}
                {locked && (
                  <span id={reasonId} className="ml-auto text-xs text-[var(--muted)]">
                    has {decks} {decks === 1 ? 'deck' : 'decks'}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
