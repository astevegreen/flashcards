import type { Note } from '../model/types.ts';
import sounds from './generated/ko-sounds.ts';

/**
 * How a Korean starter card's word sounds, in English letters, or undefined for any other card.
 *
 * It is looked up when the card is shown, never stored in the note. So a deck added long ago shows
 * it at once, with no event written and no card or review touched, and the built-in Korean card
 * type stays the same on every device. A word the user changed has no spelling here, so an edited
 * card never shows the old word's sound.
 *
 * Its own entry point (`@flash/core/starter-sounds`): the table loads only with a card that needs it.
 */
export function starterSound(note: Pick<Note, 'source_key' | 'fields'>): string | undefined {
  if (!Object.hasOwn(sounds, note.source_key)) return undefined;
  const entry = sounds[note.source_key];
  return entry?.word === note.fields['word'] ? entry?.sound : undefined;
}
