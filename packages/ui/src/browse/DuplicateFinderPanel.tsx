import {
  createBulkEvents,
  planBulkNoteAction,
  type BulkNoteAction,
  type Note,
  noteField,
} from '@flash/core';
import {
  DUPLICATE_TAG,
  extraDuplicateCopies,
  findDuplicateGroups,
  planDuplicateTagAdds,
} from '@flash/core/duplicates';
import { useMemo, useState } from 'react';
import { tagText } from '../components/tagText.ts';
import { useApp } from '../state/AppContext.tsx';
import { eventTimeMs } from '../state/useNow.ts';

/** Groups shown per page; "Show more" reveals the next page. */
const PAGE_SIZE = 50;

export interface DuplicateFinderPanelProps {
  /** Opens a note in the Browse editor. */
  onOpen: (note: Note) => void;
  onClose: () => void;
}

const buttonClass =
  'shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold text-[var(--fg)] hover:opacity-90 disabled:opacity-40';

const plural = (n: number) => (n === 1 ? '' : 's');
const notesText = (n: number) => `${n} note${n === 1 ? '' : 's'}`;

/** Asks before archiving more than one note; one note archives at once, as before. */
function confirmArchive(count: number): boolean {
  if (count <= 1 || typeof window === 'undefined') return true;
  return window.confirm(
    `Archive ${notesText(count)}? Their review history is kept, and you can restore them from Archived in Library.`,
  );
}

/**
 * Duplicate finder, lazily loaded from Browse: notes whose key field matches after NFC, trimming
 * and ruby stripping (`@flash/core/duplicates`), grouped across decks. Open, tag or archive go
 * through the same planned bulk events as the bulk edit bar. Notes can also be selected (one by
 * one, or every copy but the oldest of each group) and archived or tagged together; archiving is
 * the only removal, so every note stays restorable. Text renders as plain text (§13).
 */
export function DuplicateFinderPanel({ onOpen, onClose }: Readonly<DuplicateFinderPanelProps>) {
  const { state, stateVersion, emitEvents, getEventFactory } = useApp();
  const [acrossDecksOnly, setAcrossDecksOnly] = useState(true);
  const [distinguishHanja, setDistinguishHanja] = useState(true);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [newTags, setNewTags] = useState(DUPLICATE_TAG);

  const groups = useMemo(
    () => findDuplicateGroups(state, { acrossDecksOnly, distinguishHanja }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, acrossDecksOnly, distinguishHanja],
  );

  // Only the groups on screen: a bulk action never reaches a note the user cannot see. Archived
  // notes leave the groups, and "Show more" pages are hidden until opened, so both drop out.
  const shownGroups = useMemo(() => groups.slice(0, shown), [groups, shown]);
  const shownNoteIds = useMemo(() => new Set(shownGroups.flatMap((g) => g.noteIds)), [shownGroups]);
  const selectedIds = [...selected].filter((id) => shownNoteIds.has(id));

  const toggleNote = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selectExtraCopies = () => setSelected(new Set(extraDuplicateCopies(state, shownGroups)));

  const tagGroup = (noteIds: readonly string[]) => {
    // Set-union adds (`NoteTagsAdded`), so a concurrent tag edit elsewhere is never overwritten.
    const payloads = planDuplicateTagAdds(state, noteIds);
    if (payloads.length > 0) {
      const factory = getEventFactory();
      const nowMs = eventTimeMs();
      emitEvents(payloads.map((p) => factory.create('NoteTagsAdded', p, nowMs)));
    }
    setMessage(`Tagged "${DUPLICATE_TAG}" on ${notesText(payloads.length)}.`);
  };

  const run = (
    noteIds: readonly string[],
    action: BulkNoteAction,
    verb: string,
    after = '',
  ): boolean => {
    const plan = planBulkNoteAction(state, noteIds, action);
    if (plan.error) {
      setMessage(
        plan.error.code === 'invalid_tag'
          ? `"${plan.error.tag}" is not a valid tag name (no "," or ";", no empty "::" parts).`
          : 'That change could not be made.',
      );
      return false;
    }
    if (plan.events.length > 0) {
      emitEvents(createBulkEvents(getEventFactory(), plan.events, eventTimeMs()));
    }
    setMessage(`${verb} ${notesText(plan.changedNoteCount)}.${after}`);
    return true;
  };

  const archiveSelected = () => {
    if (selectedIds.length === 0 || !confirmArchive(selectedIds.length)) return;
    if (
      run(selectedIds, { kind: 'archive' }, 'Archived', ' Restore them from Archived in Library.')
    ) {
      setSelected(new Set());
    }
  };

  const tagSelected = () => {
    const tags = newTags
      .split(/[;,]/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (tags.length === 0 || selectedIds.length === 0) return;
    const quoted = tags.map((t) => '"' + tagText(t) + '"').join(', ');
    run(selectedIds, { kind: 'add_tags', tags }, `Added ${quoted} to`);
  };

  const secondaryText = (note: Note): string => {
    const deck = state.decks.get(note.deck_id);
    const fields = state.noteTypes.get(deck?.note_type_id ?? '')?.fields ?? [];
    const meaning = fields.find((f) => f.key === 'meaning') ?? fields[1];
    return meaning ? (noteField(note, meaning.key) ?? '') : '';
  };

  const summaryText =
    groups.length === 0
      ? 'No duplicates found.'
      : `${groups.length} duplicate group${plural(groups.length)} found.`;

  return (
    <div
      role="region"
      aria-label="Duplicates"
      data-testid="duplicate-finder"
      className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">
          Duplicates{' '}
          <span
            data-testid="duplicate-group-count"
            className="text-sm font-normal text-[var(--muted)]"
          >
            ({groups.length})
          </span>
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--muted)]">
            <input
              type="checkbox"
              data-testid="duplicate-across-decks"
              checked={acrossDecksOnly}
              onChange={(e) => {
                setAcrossDecksOnly(e.target.checked);
                setShown(PAGE_SIZE);
              }}
            />
            Only across decks
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--muted)]">
            <input
              type="checkbox"
              data-testid="duplicate-distinguish-hanja"
              checked={distinguishHanja}
              onChange={(e) => {
                setDistinguishHanja(e.target.checked);
                setShown(PAGE_SIZE);
              }}
            />
            <span>Separate by Hanja</span>
          </label>
          <button type="button" onClick={onClose} className={buttonClass}>
            Close
          </button>
        </div>
      </div>
      <p className="text-xs text-[var(--muted)]">
        Notes with the same key field (such as Word or Hanja), ignoring ruby readings and extra
        spaces, in decks of the same language. In Korean decks, notes with different Hanja are
        treated as distinct homonyms unless &ldquo;Separate by Hanja&rdquo; is unchecked. Useful
        when an imported list (HSK, JLPT) overlaps your own decks. Archiving keeps a note&apos;s
        review history; you can restore it from Archived in Library. Nothing here deletes a note.
      </p>
      {groups.length > 0 && (
        <div
          data-testid="duplicate-bulk-bar"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2"
        >
          <button
            type="button"
            data-testid="duplicate-select-extras"
            title="In each group shown, keeps the oldest note (earliest deck, then first added) and selects the rest"
            onClick={selectExtraCopies}
            className={buttonClass}
          >
            Select extra copies
          </button>
          <button
            type="button"
            data-testid="duplicate-select-none"
            disabled={selectedIds.length === 0}
            onClick={() => setSelected(new Set())}
            className={buttonClass}
          >
            Select none
          </button>
          <button
            type="button"
            data-testid="duplicate-archive-selected"
            disabled={selectedIds.length === 0}
            onClick={archiveSelected}
            className={buttonClass}
          >
            Archive selected ({selectedIds.length})
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              tagSelected();
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              aria-label="Tag for the selected notes"
              data-testid="duplicate-tag-input"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              className="w-28 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs"
            />
            <button
              type="submit"
              data-testid="duplicate-tag-selected"
              disabled={selectedIds.length === 0 || newTags.trim() === ''}
              className={buttonClass}
            >
              Tag selected
            </button>
          </form>
        </div>
      )}
      {/* Always mounted so a screen reader announces results and changes as they appear. */}
      <div role="status" aria-live="polite" data-testid="duplicate-live">
        {message && (
          <div data-testid="duplicate-message" className="text-xs text-[var(--muted)]">
            {message}
          </div>
        )}
        <span className="sr-only" data-testid="duplicate-summary">
          {summaryText}
        </span>
      </div>
      {groups.length === 0 ? (
        <div className="py-4 text-center text-sm text-[var(--muted)]">No duplicates found.</div>
      ) : (
        <ul className="flex flex-col gap-2">
          {shownGroups.map((group) => {
            const notes = group.noteIds
              .map((id) => state.notes.get(id))
              .filter((n): n is Note => n !== undefined);
            return (
              <li
                key={`${group.language}:${group.key}:${group.hanja ?? ''}`}
                data-testid="duplicate-group"
                className="flex flex-col gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-semibold" lang={group.language}>
                    {group.key}
                    {group.hanja !== undefined && !group.key.includes(group.hanja) && (
                      <span className="ml-1.5 font-normal text-[var(--muted)]">
                        ({group.hanja})
                      </span>
                    )}
                    <span className="ml-2 text-xs font-normal text-[var(--muted)]">
                      {notesText(notes.length)} in {group.deckIds.length} deck
                      {group.deckIds.length === 1 ? '' : 's'}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="duplicate-tag-group"
                    onClick={() => tagGroup(group.noteIds)}
                    className={buttonClass}
                  >
                    Tag “{DUPLICATE_TAG}”
                  </button>
                </div>
                <ul className="flex flex-col gap-1">
                  {notes.map((note) => (
                    <li
                      key={note.id}
                      data-testid={`duplicate-note-${note.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          data-testid="duplicate-select"
                          checked={selected.has(note.id)}
                          onChange={() => toggleNote(note.id)}
                          aria-label={`Select ${state.decks.get(note.deck_id)?.name ?? 'Deck'}: ${group.key}`}
                          className="shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate">
                          <span className="font-semibold">
                            {state.decks.get(note.deck_id)?.name ?? 'Deck'}
                          </span>
                          <span className="ml-2 text-[var(--muted)]">{secondaryText(note)}</span>
                        </span>
                      </label>
                      <span className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="duplicate-open"
                          onClick={() => onOpen(note)}
                          className={buttonClass}
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          data-testid="duplicate-archive"
                          onClick={() => run([note.id], { kind: 'archive' }, 'Archived')}
                          className={buttonClass}
                        >
                          Archive
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
      {groups.length > shown && (
        <button
          type="button"
          data-testid="duplicate-show-more"
          onClick={() => setShown((n) => n + PAGE_SIZE)}
          className={`${buttonClass} self-center`}
        >
          Show more ({groups.length - shown} left)
        </button>
      )}
    </div>
  );
}
