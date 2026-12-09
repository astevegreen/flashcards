// @vitest-environment happy-dom
// Deck options show the everyday controls first and tuck the rest under a collapsed "More options".
import { afterEach, describe, expect, it } from 'vitest';
import { mountDeckOptionsRow } from './helpers/deck-options.tsx';
import type { Mounted } from './helpers/app-harness.tsx';
import { must } from './helpers/app-harness.tsx';
import { click } from './helpers/mounted-dom.ts';

const DECK_ID = 'more-deck';

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

describe('Deck options "More options"', () => {
  it('keeps limits and card order outside, and retention, day start and rescheduling inside', async () => {
    const opened = await mountDeckOptionsRow(DECK_ID, 'More');
    mounted = opened.mounted;
    const { row } = opened;

    const more = must(
      row.querySelector<HTMLDetailsElement>(`[data-testid="deck-more-options-${DECK_ID}"]`),
      'the More options disclosure',
    );
    expect(more.open).toBe(false);
    expect(more.querySelector('summary')?.textContent).toBe('More options');

    const labelled = (text: string) =>
      [...row.querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === text);
    for (const basic of ['New cards / day', 'Max reviews / day', 'New card order']) {
      expect(more.contains(must(labelled(basic), basic))).toBe(false);
    }
    expect(more.contains(row.querySelector('input[aria-label="Target retention"]'))).toBe(true);
    expect(more.contains(row.querySelector(`[data-testid="deck-day-start-${DECK_ID}"]`))).toBe(
      true,
    );
    expect(more.contains(row.querySelector(`[data-testid="reschedule-deck-${DECK_ID}"]`))).toBe(
      true,
    );

    await click(must(more.querySelector('summary'), 'the summary'));
    expect(more.open).toBe(true);
  });
});
