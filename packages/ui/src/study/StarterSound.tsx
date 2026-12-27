import type { Note } from '@flash/core';
import { starterSound } from '@flash/core/starter-sounds';

/** How a Korean starter word is said, in English letters; nothing on any other card. */
export function StarterSound({ note }: Readonly<{ note: Note }>) {
  const sound = starterSound(note);
  if (sound === undefined) return null;
  return (
    <div data-testid="starter-sound" lang="ko-Latn" className="text-lg text-[var(--muted)]">
      {sound}
    </div>
  );
}
