const MAX_STEM_LENGTH = 80;
const MARK = /^\p{M}$/u;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;

/** Drops one "-" from each end (runs of "-" never survive the replace, so one is enough). */
function trimDash(text: string): string {
  const start = text.startsWith('-') ? 1 : 0;
  const end = text.length > start && text.endsWith('-') ? text.length - 1 : text.length;
  return text.slice(start, end);
}

/**
 * Caps a string at `MAX_STEM_LENGTH` code points (never inside a surrogate pair) and never between
 * a letter and the combining marks that follow it: a cut that would strand marks backs up over
 * their base letter.
 */
function capLength(text: string): string {
  const points = Array.from(text);
  let end = Math.min(points.length, MAX_STEM_LENGTH);
  while (end > 0 && end < points.length && MARK.test(points[end] ?? '')) end -= 1;
  return points.slice(0, end).join('');
}

/**
 * A file name without its extension, made from a deck, page or course name. Keeps letters, marks
 * (Devanagari vowel signs, Thai tone marks, accents) and digits of any script (`日本語` stays
 * `日本語`, `हिन्दी` stays `हिन्दी`), composed to NFC so a decomposed `が` or `é` stays whole. Turns
 * runs of anything else, including every character Windows, macOS and Android forbid, into one
 * "-", trims "-", caps the length, and avoids Windows device names (`CON`, `NUL`). Dots and
 * spaces are such characters, so none lead or trail. Returns `fallback` when nothing is left.
 */
export function safeFileStem(name: string, fallback = 'deck'): string {
  const dashed = trimDash(
    name
      .normalize('NFC')
      .toLowerCase()
      .normalize('NFC')
      .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, '-'),
  );
  const stem = trimDash(capLength(dashed));
  if (stem === '') return fallback;
  return WINDOWS_RESERVED.test(stem) ? `${stem}-file` : stem;
}
