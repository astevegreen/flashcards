import { stripRichText } from '@flash/core';
import { noteKeyField, type TopicCounts } from '@flash/core/stats';
import { useEffect, useId, useMemo, useRef } from 'react';
import { useApp } from '../state/AppContext.tsx';
import type { LocalClock } from '../state/useNow.ts';
import { plural, StateMark, TOPIC_STATES } from './topicStates.tsx';
import {
  preparePractice,
  prepareStudy,
  topicReadiness,
  type StudyTarget,
  type TopicReadiness,
} from './topicStudy.ts';

export interface TopicSheetProps {
  target: StudyTarget;
  /** "topic", "section", "words", "deck" or "cards": what the Study button names. */
  noun: string;
  counts: TopicCounts;
  /** Why the topic is marked: suggested next, overlooked. */
  notes: readonly string[];
  /** How many subtopics it has; 0 leaves out their button. */
  subtopics: number;
  /** The words to list, for a shared character. */
  wordIds: readonly string[] | undefined;
  clock: LocalClock;
  onOpenSubtopics: () => void;
  /** Opens Study, once the sheet has set up what it shows. */
  onStudy: () => void;
  onClose: () => void;
}

const BUTTON_CLASS = 'min-h-11 w-full rounded-xl px-4 py-2 text-sm font-semibold';
const PRIMARY_CLASS = `${BUTTON_CLASS} bg-[var(--accent)] text-[var(--on-accent)] hover:opacity-90`;

/** Closes a modal on a press outside it, where the browser has no `closedby` (Safari). */
function closeOnOutsideClick(dialog: HTMLDialogElement): (() => void) | undefined {
  if ('closedBy' in HTMLDialogElement.prototype) return undefined;
  const onClick = (e: MouseEvent) => {
    // The backdrop's clicks land on the dialog itself; so do those on its own padding.
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    const inside =
      e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) dialog.close();
  };
  dialog.addEventListener('click', onClick);
  return () => dialog.removeEventListener('click', onClick);
}

function readinessText(readiness: TopicReadiness, total: number): string {
  if (total === 0) return 'No cards to study yet.';
  if (readiness.kind === 'ready') return `${plural(readiness.cards, 'card')} ready now.`;
  if (readiness.kind === 'practice') {
    return 'Nothing is ready right now. Practice does not change the schedule.';
  }
  return "You've practised these today.";
}

/** The words that share a character, each with its meaning, in deck order. */
function SharedWords({ noteIds }: Readonly<{ noteIds: readonly string[] }>) {
  const { state } = useApp();
  const words = noteIds.flatMap((id) => {
    const note = state.notes.get(id);
    const deck = note && state.decks.get(note.deck_id);
    const field = deck && noteKeyField(state.noteTypes.get(deck.note_type_id));
    if (!note || field === undefined) return [];
    const text = (key: string) => stripRichText(note.fields[key] ?? '');
    return [{ id, word: text(field), meaning: text('meaning') }];
  });
  return (
    <ul
      aria-label="Words"
      tabIndex={0}
      data-testid="topic-words"
      className="mt-3 max-h-44 overflow-y-auto rounded-xl bg-[var(--surface-2)] px-3 py-1 text-sm"
    >
      {words.map(({ id, word, meaning }) => (
        <li key={id} className="flex gap-3 py-1">
          <span lang="ko" className="shrink-0 font-semibold">
            {word}
          </span>
          <span className="min-w-0 break-words text-[var(--muted)]">{meaning}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * What a tap on the map opens: a topic's four counts, and one button that studies it. The button
 * follows what Study would show, so it never opens an empty screen.
 */
export function TopicSheet({
  target,
  noun,
  counts,
  notes,
  subtopics,
  wordIds,
  clock,
  onOpenSubtopics,
  onStudy,
  onClose,
}: Readonly<TopicSheetProps>) {
  const { state, stateVersion, getEventFactory, emitEvents } = useApp();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const readiness = useMemo(
    () => topicReadiness(state, target, clock),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, target, clock],
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (!dialog.open) dialog.showModal();
    // The browser picks ✕, the first button. (React's autoFocus runs before the dialog opens.)
    mainButtonRef.current?.focus();
    return closeOnOutsideClick(dialog);
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-testid="topic-sheet"
      {...({ closedby: 'any' } as Record<string, string>)}
      className="flash-dialog mx-auto mt-auto mb-0 w-full max-w-md rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] text-[var(--fg)] shadow-2xl sm:my-auto sm:rounded-2xl sm:pb-5"
      onClose={onClose}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 id={titleId} className="min-w-0 text-lg font-semibold break-words">
          {target.label}
        </h2>
        <button
          type="button"
          aria-label="Close"
          data-testid="topic-sheet-close"
          onClick={() => dialogRef.current?.close()}
          className="-mr-2 -mt-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:text-[var(--fg)]"
        >
          ✕
        </button>
      </div>
      {notes.map((note) => (
        <p key={note} data-testid="topic-sheet-note" className="text-sm text-[var(--muted)]">
          {note}
        </p>
      ))}
      {wordIds && <SharedWords noteIds={wordIds} />}
      <dl className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {TOPIC_STATES.map(({ key, label }) => (
          <div key={key} className="flex items-center gap-2 py-2 text-sm">
            <StateMark state={key} />
            <dt>{label}</dt>
            <dd data-testid={`topic-count-${key}`} className="ml-auto font-semibold tabular-nums">
              {counts[key]}
            </dd>
          </div>
        ))}
      </dl>
      <p data-testid="topic-readiness" className="mt-3 text-sm text-[var(--muted)]">
        {readinessText(readiness, counts.total)}
      </p>
      <div className="mt-3 flex flex-col gap-2">
        {readiness.kind === 'ready' && (
          <button
            type="button"
            ref={mainButtonRef}
            data-testid="topic-study"
            className={PRIMARY_CLASS}
            onClick={() => {
              prepareStudy(target, state.preferences.study_method);
              onStudy();
            }}
          >
            Study {noun === 'cards' || noun === 'words' ? `these ${noun}` : `this ${noun}`}
          </button>
        )}
        {readiness.kind === 'practice' && (
          <button
            type="button"
            ref={mainButtonRef}
            data-testid="topic-practice"
            className={PRIMARY_CLASS}
            onClick={() => {
              preparePractice(target, { state, getEventFactory, emitEvents });
              onStudy();
            }}
          >
            Practise these anyway
          </button>
        )}
        {subtopics > 0 && (
          <button
            type="button"
            data-testid="topic-subtopics"
            className={`${BUTTON_CLASS} border border-[var(--border)] hover:bg-[var(--surface-2)]`}
            onClick={onOpenSubtopics}
          >
            See {plural(subtopics, noun === 'section' ? 'smaller section' : 'subtopic')}
          </button>
        )}
      </div>
    </dialog>
  );
}
