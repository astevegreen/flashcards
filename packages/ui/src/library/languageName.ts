import { normalizeLanguage } from '@flash/core';

// A Map: a tag from an imported file such as `constructor` must not find an Object.prototype member.
const LANGUAGE_NAMES: ReadonlyMap<string, string> = new Map([
  ['en', 'English'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['zh-Hans', 'Chinese'],
]);

let displayNames: Intl.DisplayNames | undefined;

/** A readable name for a language tag: `en-US` reads English; an empty tag reads "no language". */
export function languageName(language: string): string {
  const known = LANGUAGE_NAMES.get(normalizeLanguage(language));
  if (known) return known;
  const tag = language.trim();
  if (tag === '') return 'no language';
  try {
    displayNames ??= new Intl.DisplayNames(['en'], { type: 'language' });
    return displayNames.of(tag) ?? tag;
  } catch {
    return tag;
  }
}
