import { STUDY_SET_NAME_MAX_LENGTH, type CategoryCriterion } from '@flash/core';

export interface StudySetNameInput {
  /** Names of the decks in scope; empty for all decks. */
  deckNames: readonly string[];
  /** The tag criterion chosen in the filter panel. */
  categories?: CategoryCriterion | undefined;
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
 * The name "Save as set" suggests, from what was chosen: deck, tags, then preset, joined with
 * ` · ` (e.g. `economy`, `Korean sentences · economy`, `economy · Trouble cards`). A filter with
 * none of those (states only, from Browse) falls back to "Study this filter".
 */
export function studySetDefaultName({
  deckNames,
  categories,
  presetName,
}: StudySetNameInput): string {
  const parts = [deckNames.join(', '), tagLabel(categories), presetName].filter(
    (part): part is string => Boolean(part),
  );
  const name = parts.length > 0 ? parts.join(' · ') : 'Study this filter';
  return name.length > STUDY_SET_NAME_MAX_LENGTH
    ? `${name.slice(0, STUDY_SET_NAME_MAX_LENGTH - 1)}…`
    : name;
}
