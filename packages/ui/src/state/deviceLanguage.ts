import { SUPPORTED_LANGUAGES } from '@flash/core';

/**
 * The supported language this device's own UI language maps to (`navigator.language`'s primary
 * subtag: `en-GB` → `en`, `zh-CN` → `zh-Hans`), or `undefined` when it maps to none. Kept in UI
 * code: `@flash/core` stays free of DOM APIs.
 */
export function deviceLanguageCode(
  navigatorLanguage: string | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.language,
): string | undefined {
  const primary = navigatorLanguage?.split(/[-_]/)[0]?.toLowerCase();
  if (!primary) return undefined;
  const code = primary === 'zh' ? 'zh-Hans' : primary;
  return SUPPORTED_LANGUAGES.find((supported) => supported === code);
}
