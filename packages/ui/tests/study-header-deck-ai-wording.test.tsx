// @vitest-environment happy-dom
// Study header: a fixed "Study deck ▾" label over the native deck select, with the active deck's
// name as muted text below it. AI-drafted notes say "Check AI card" (Study) and "AI cards to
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
  it('keeps the label "Study deck ▾" and shows the active deck as muted text', async () => {
    const m = await mountStudy();
    const select = deckSelect(m);
    const label = must(select.parentElement).textContent;
    expect(label).toContain('Study deck ▾');
    expect(byTestId(m, 'study-deck-name')?.textContent).toBe('All decks');

    const deck = must([...m.app().state.decks.values()].find((d) => d.name === CLOZE_DECK));
    await act(async () => m.app().setActiveDeckId(deck.id));
    await flush();
    // The button text stays fixed; the deck name moves to the muted line.
    expect(must(deckSelect(m).parentElement).textContent).toContain('Study deck ▾');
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
