/**
 * The grouping someone chose for each deck's map. Device-local, in `localStorage` (never synced as
 * an event), as deck id → tag key. Every tag together is stored as `''`.
 */
export const MAP_GROUPING_KEY = 'flash:map:grouping';

function readChoices(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(MAP_GROUPING_KEY) ?? '{}');
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The choice for a deck, or `undefined` when none was made on this device. */
export function readGroupingChoice(deckId: string): string | undefined {
  const choices = readChoices();
  const choice = Object.hasOwn(choices, deckId) ? choices[deckId] : undefined;
  return typeof choice === 'string' ? choice : undefined;
}

export function storeGroupingChoice(deckId: string, choice: string): void {
  try {
    const choices = { ...readChoices(), [deckId]: choice };
    globalThis.localStorage?.setItem(MAP_GROUPING_KEY, JSON.stringify(choices));
  } catch {
    // Storage blocked (private mode): the choice lasts while the map is open.
  }
}
