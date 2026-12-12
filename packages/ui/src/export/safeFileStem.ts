const MAX_STEM_LENGTH = 80;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;

/** Drops one "-" from each end (runs of "-" never survive the replace, so one is enough). */
function trimDash(text: string): string {
  const start = text.startsWith('-') ? 1 : 0;
  const end = text.length > start && text.endsWith('-') ? text.length - 1 : text.length;
  return text.slice(start, end);
}

/**
 * A file name without its extension, made from a deck, page or course name. Keeps letters and
 * digits of any script (`日本語` stays `日本語`), turns runs of anything else, including every
 * character Windows, macOS and Android forbid, into one "-", trims "-", caps the length, and
 * avoids Windows device names (`CON`, `NUL`). Dots and spaces are such characters, so none
 * lead or trail. Returns `fallback` when nothing is left.
 */
export function safeFileStem(name: string, fallback = 'deck'): string {
  const dashed = trimDash(
    name
      .normalize('NFC')
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}]+/gu, '-'),
  );
  const stem = trimDash(Array.from(dashed).slice(0, MAX_STEM_LENGTH).join(''));
  if (stem === '') return fallback;
  return WINDOWS_RESERVED.test(stem) ? `${stem}-file` : stem;
}
