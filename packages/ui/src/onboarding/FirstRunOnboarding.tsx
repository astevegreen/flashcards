import { useState } from 'react';
import { deviceLocale, orderOnboardingLanguages } from './languageOrder.ts';
import { ONBOARDING_DECKS, type OnboardingDeckInfo } from './starterDecks.ts';

/**
 * First-run onboarding (Phase 13, held to the Phase 14 bar): pick a language, then a starter
 * deck, and the first card is on screen (no sign-in, works offline). A language with exactly one
 * starter deck adds it at once, so that is one tap; a language with several lists them as a
 * second step. There is no "Step N of 2" counter, since the second step does not always come.
 * Skippable at any step. Sync is offered after the first finished session, not here (see `SyncPrompt`).
 *
 * Part of the lazily loaded empty-collection chunk, never the initial study bundle (§8). The card
 * reserves the height of its taller step (step 1, four languages) so nothing below it moves when
 * the step changes or a load error appears; the footer is pinned to the bottom of that space.
 */

const LANGUAGE_LABELS: Readonly<Record<string, { name: string; native: string }>> = {
  ko: { name: 'Korean', native: '한국어' },
  ja: { name: 'Japanese', native: '日本語' },
  'zh-Hans': { name: 'Mandarin', native: '中文' },
  en: { name: 'English', native: 'English' },
};

function languageLabel(language: string): { name: string; native: string } {
  return LANGUAGE_LABELS[language] ?? { name: language, native: language };
}

/** Languages that have at least one starter deck, in sample-deck order. */
export function onboardingLanguages(
  decks: readonly OnboardingDeckInfo[] = ONBOARDING_DECKS,
): string[] {
  return [...new Set(decks.map((d) => d.language))];
}

export function starterDecksFor(
  language: string,
  decks: readonly OnboardingDeckInfo[] = ONBOARDING_DECKS,
): OnboardingDeckInfo[] {
  return decks.filter((d) => d.language === language);
}

const CHOICE_CLASS =
  'flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-left text-sm font-semibold hover:border-[var(--accent)] hover:bg-[var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]';
const LINK_CLASS =
  'min-h-11 rounded-lg px-3 py-2 text-sm font-medium text-[var(--muted)] hover:text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]';

function plural(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`;
}

export function FirstRunOnboarding({
  onPickDeck,
  onSkip,
  busy = false,
  error,
  decks: offered = ONBOARDING_DECKS,
}: Readonly<{
  onPickDeck: (deck: OnboardingDeckInfo) => void;
  onSkip: () => void;
  /** A starter deck is loading: deck choices are disabled. */
  busy?: boolean;
  /** Why the last pick failed; shown inside the reserved card height. */
  error?: string;
  /** The decks on offer; defaults to `ONBOARDING_DECKS` (tests pass their own). */
  decks?: readonly OnboardingDeckInfo[];
}>) {
  const [language, setLanguage] = useState<string | undefined>(undefined);
  const [languages] = useState(() =>
    orderOnboardingLanguages(onboardingLanguages(offered), deviceLocale()),
  );
  const decks = language === undefined ? [] : starterDecksFor(language, offered);

  const pickLanguage = (lang: string) => {
    const only = starterDecksFor(lang, offered);
    // One deck: nothing to choose, so add it as step 2 would (a failure keeps this list open).
    if (only.length === 1 && only[0] !== undefined) onPickDeck(only[0]);
    else setLanguage(lang);
  };

  return (
    <section
      aria-labelledby="onboarding-title"
      data-testid="onboarding"
      className="flex min-h-[22rem] w-full max-w-md flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4 text-left"
    >
      <h2 id="onboarding-title" className="text-base font-bold">
        {language === undefined ? 'What are you learning?' : 'Pick a starter deck'}
      </h2>
      {language === undefined ? (
        <ul className="flex flex-col gap-2" aria-label="Languages">
          {languages.map((lang) => {
            const label = languageLabel(lang);
            return (
              <li key={lang}>
                <button
                  type="button"
                  data-testid={`onboarding-language-${lang}`}
                  disabled={busy}
                  onClick={() => pickLanguage(lang)}
                  className={CHOICE_CLASS}
                >
                  <span>{label.name}</span>
                  {label.native !== label.name && (
                    <span lang={lang} className="font-normal text-[var(--muted)]">
                      {label.native}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="flex flex-col gap-2" aria-label="Starter decks">
          {decks.map((deck) => (
            <li key={deck.slug}>
              <button
                type="button"
                data-testid={`onboarding-deck-${deck.slug}`}
                disabled={busy}
                onClick={() => onPickDeck(deck)}
                className={CHOICE_CLASS}
              >
                <span>{deck.name}</span>
                <span className="font-normal text-[var(--muted)]">
                  {plural(deck.noteCount, 'note')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error !== undefined && (
        <p
          role="alert"
          data-testid="onboarding-error"
          className="text-sm text-[var(--danger,#dc2626)]"
        >
          {error}
        </p>
      )}
      <div className="mt-auto flex items-center justify-between gap-2">
        {language === undefined ? (
          <span />
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setLanguage(undefined)}
            className={LINK_CLASS}
          >
            Back
          </button>
        )}
        <button type="button" data-testid="onboarding-skip" onClick={onSkip} className={LINK_CLASS}>
          Skip for now
        </button>
      </div>
    </section>
  );
}

export default FirstRunOnboarding;
