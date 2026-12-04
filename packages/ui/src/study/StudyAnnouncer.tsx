import { useState } from 'react';

export interface StudyAnnouncementState {
  caughtUp: boolean;
  revealStep: number;
  totalRevealSteps: number;
  /** The answer was shown for this card: step 0 is then a flip back, not a new card. */
  answerSeen?: boolean;
  /** "Turn the card": each step is a side of its own and the last side shows everything. */
  turn?: boolean;
}

/** What the screen reader hears as the study flow moves on (§10). */
export function studyAnnouncementText({
  caughtUp,
  revealStep,
  totalRevealSteps,
  answerSeen = false,
  turn = false,
}: StudyAnnouncementState): string {
  if (caughtUp) return 'No more cards to study right now.';
  if (revealStep <= 0) return answerSeen ? 'Front shown.' : 'Next card.';
  if (turn && totalRevealSteps > 1) {
    const side = `Side ${revealStep + 1} of ${totalRevealSteps + 1}`;
    return revealStep < totalRevealSteps ? `${side}.` : `${side}, everything shown.`;
  }
  if (totalRevealSteps > 1) return `Answer shown, step ${revealStep} of ${totalRevealSteps}.`;
  return 'Answer shown.';
}

export interface StudyAnnouncerProps extends StudyAnnouncementState {
  cardId: string | undefined;
}

/**
 * A polite live region that announces revealing a card and moving to the next one. Two cards in
 * a row read the same "Next card.", so each new card flips a trailing no-break space: the text
 * changes and the screen reader speaks it again. The due-count sentence is not here: the study
 * screen renders it eagerly, so readers have it before this lazy chunk arrives.
 */
export function StudyAnnouncer({ cardId, ...state }: Readonly<StudyAnnouncerProps>) {
  const [seen, setSeen] = useState({ cardId, serial: 0 });
  if (seen.cardId !== cardId) setSeen({ cardId, serial: seen.serial + 1 });
  const text = studyAnnouncementText(state) + (seen.serial % 2 === 1 ? '\u00a0' : '');
  return (
    <p data-testid="study-announcer" role="status" aria-live="polite" className="sr-only">
      {text}
    </p>
  );
}
