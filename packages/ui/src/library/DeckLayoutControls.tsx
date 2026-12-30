import type { Deck, Layout, NoteType } from '@flash/core';
import {
  directionLabels,
  directionOf,
  findDirectionLayouts,
  hasOtherLayouts,
  type DirectionLayouts,
  type StudyDirection,
} from './studyDirection.ts';

/**
 * The deck menu's "Study direction" choice: word first, meaning first, or both ways. It stands in
 * for the Recognition and Production toggles. A deck whose enabled layouts match no option shows
 * no choice, and nothing is written until the user picks one.
 */
function StudyDirectionSelect({
  deck,
  noteType,
  pair,
  production,
  enabledIds,
  onChange,
}: Readonly<{
  deck: Deck;
  noteType: NoteType | undefined;
  pair: DirectionLayouts;
  /** The Production layout, whose front field names the meaning language. */
  production: Layout | undefined;
  enabledIds: ReadonlySet<string>;
  onChange: (direction: StudyDirection) => void;
}>) {
  const labels = directionLabels(deck, noteType, production);
  const current = directionOf(enabledIds, pair);
  return (
    <select
      aria-label="Study direction"
      data-testid={`study-direction-${deck.id}`}
      value={current ?? ''}
      onChange={(e) => {
        if (e.target.value !== '') onChange(e.target.value as StudyDirection);
      }}
      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 text-xs font-medium"
    >
      {current === undefined && (
        <option value="" disabled>
          Choose a direction
        </option>
      )}
      <option value="recognition">{labels.recognition}</option>
      <option value="production">{labels.production}</option>
      <option value="both">Both ways</option>
      {hasOtherLayouts(enabledIds, pair) && <option value="other">Other card types only</option>}
    </select>
  );
}

/**
 * The layout controls in a deck row's ⋯ menu: the Study direction choice when the deck has both a
 * Recognition and a Production layout, then a toggle for each other layout (Draw, custom Typed,
 * Choice, Cloze, Listen). A deck without that pair keeps a toggle for every layout. Ships in the
 * Library screen's lazy chunk (§8).
 */
export function DeckLayoutControls({
  deck,
  noteType,
  layouts,
  enabledIds,
  onDirection,
  onToggle,
}: Readonly<{
  deck: Deck;
  noteType: NoteType | undefined;
  /** Every layout of the deck's note type. */
  layouts: readonly Layout[];
  enabledIds: ReadonlySet<string>;
  onDirection: (direction: StudyDirection) => void;
  onToggle: (layoutId: string) => void;
}>) {
  const pair = findDirectionLayouts(layouts);
  const toggles = pair
    ? layouts.filter((l) => l.id !== pair.recognitionId && l.id !== pair.productionId)
    : layouts;
  return (
    <>
      {pair && (
        <div className="flex flex-col gap-1">
          <span aria-hidden="true" className="text-xs text-[var(--muted)]">
            Study direction
          </span>
          <StudyDirectionSelect
            deck={deck}
            noteType={noteType}
            pair={pair}
            production={layouts.find((l) => l.id === pair.productionId)}
            enabledIds={enabledIds}
            onChange={onDirection}
          />
        </div>
      )}
      {toggles.length > 0 && (
        <div role="group" aria-label="Card types" className="flex flex-col gap-1">
          <span aria-hidden="true" className="text-xs text-[var(--muted)]">
            Card types
          </span>
          <div className="flex flex-wrap gap-1.5">
            {toggles.map((layout) => {
              const active = enabledIds.has(layout.id);
              return (
                <button
                  key={layout.id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`layout-toggle-${deck.id}-${layout.name.toLowerCase()}`}
                  onClick={() => onToggle(layout.id)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  {layout.name}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
