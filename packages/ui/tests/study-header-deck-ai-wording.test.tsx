// @vitest-environment happy-dom
// Study header: the active deck's name over the native deck select. AI-drafted notes say "Check AI card" (Study) and "AI cards to
// check (N)" (Library), not "Needs review", which read like spaced-repetition review.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowseScreen } from '../src/screens/BrowseScreen.tsx';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { flush, mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

const CLOZE_DECK = 'Japanese Particles Cloze (JA)';

async function mountStudy(): Promise<Mounted> {
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    initialEvents: sampleEvents(),
  });
  await flush();
  return mounted;
}

const deckSelect = (m: Mounted) =>
  must(m.container.querySelector<HTMLSelectElement>('select[aria-label="Select deck to study"]'));

describe('Study header deck button', () => {
  it('shows the active deck name over the native select', async () => {
    const m = await mountStudy();
    expect(byTestId(m, 'study-deck-name')?.textContent).toBe('All decks');

    const deck = must([...m.app().state.decks.values()].find((d) => d.name === CLOZE_DECK));
    await act(async () => m.app().setActiveDeckId(deck.id));
    await flush();
    expect(byTestId(m, 'study-deck-name')?.textContent).toBe(CLOZE_DECK);
    // The native select still drives the choice (the OS picker).
    expect(deckSelect(m).value).toBe(deck.id);
  }, 30_000);
});

describe('AI card wording', () => {
  it('Study marks an unchecked AI card "Check AI card"', async () => {
    const m = await mountStudy();
    const deck = must([...m.app().state.decks.values()].find((d) => d.name === CLOZE_DECK));
    await act(async () => m.app().setActiveDeckId(deck.id));
    await flush();
    // Rate through the deck until the AI-drafted card comes up.
    for (let i = 0; i < 8 && !byTestId(m, 'needs-review-badge'); i += 1) {
      await click(must(byTestId(m, 'reveal-button')));
      await click(must(byTestId(m, 'rate-good')));
      await flush();
    }
    expect(byTestId(m, 'needs-review-badge')?.textContent).toBe('Check AI card');
    expect(byTestId(m, 'mark-reviewed-btn')?.textContent).toBe('Mark checked');
    expect(m.container.textContent).not.toContain('Needs review');
  }, 30_000);

  it('Library counts "AI cards to check" and badges the note', async () => {
    mounted = await mountWithApp(<BrowseScreen />, { initialEvents: sampleEvents() });
    await flush();
    const m = mounted;
    const filter = must(byTestId<HTMLSelectElement>(m, 'browse-state-filter'));
    expect(filter.querySelector('option[value="ai_unreviewed"]')?.textContent).toBe(
      'AI cards to check (1)',
    );
    await act(async () => {
      filter.value = 'ai_unreviewed';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(byTestId(m, 'browse-needs-review-badge')?.textContent).toBe('Check AI card');
    expect(m.container.textContent).not.toContain('Needs review');
  }, 30_000);
});
