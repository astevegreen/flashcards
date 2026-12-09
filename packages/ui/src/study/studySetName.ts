import { STUDY_SET_NAME_MAX_LENGTH, type CategoryCriterion } from '@flash/core';

export interface StudySetNameInput {
  /** Names of the decks in scope; empty for all decks. */
  deckNames: readonly string[];
  /** The tag criterion chosen in the filter panel. */
  categories?: CategoryCriterion | undefined;
  /** Card states chosen in the filter panel ("New", "Due"). */
  stateNames?: readonly string[];
  /** A built-in preset's name ("Trouble cards"); leave out for the plain filter. */
  presetName?: string;
}

function tagLabel(categories: CategoryCriterion | undefined): string | null {
  const tags = categories?.tags ?? [];
  if (tags.length === 0) return null;
  if (categories?.mode === 'all') return tags.join(' + ');
  if (categories?.mode === 'none') return `not ${tags.join(', ')}`;
  return tags.join(', ');
}

/**
 * The name "Save as set" suggests (and the Study header shows), from what was chosen: deck, tags,
 * states, then preset, joined with ` · ` (e.g. `economy`, `Korean sentences · economy`,
 * `economy · Due`, `economy · Trouble cards`). With none of those it falls back to "Filtered cards".
 */
export function studySetDefaultName({
  deckNames,
  categories,
  stateNames = [],
  presetName,
}: StudySetNameInput): string {
  const parts = [
    deckNames.join(', '),
    tagLabel(categories),
    stateNames.join(', '),
    presetName,
  ].filter((part): part is string => Boolean(part));
  const name = parts.length > 0 ? parts.join(' · ') : 'Filtered cards';
  return name.length > STUDY_SET_NAME_MAX_LENGTH
    ? `${name.slice(0, STUDY_SET_NAME_MAX_LENGTH - 1)}…`
    : name;
}
