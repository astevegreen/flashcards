// @vitest-environment happy-dom
import { SAMPLE_SEED_EPOCH_MS } from '@flash/core/samples';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveStudyFilter } from '../src/study/filterStore.ts';
import { StudyFilterPanel } from '../src/study/StudyFilterPanel.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  sampleEvents,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

async function mount(deckId: string | 'first' | undefined) {
  // A fixed clock a day after the samples were made: due counts never read the real time.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SAMPLE_SEED_EPOCH_MS + 86_400_000);
  const onStart = vi.fn<(active: ActiveStudyFilter) => void>();
  const onClose = vi.fn();
  const platform = createTestPlatform(createMemoryStorage());
  const initialEvents = sampleEvents();
  // Mount once to learn a sample deck id, then render the panel for it.
  mounted = await mountWithApp(null, { platform, initialEvents });
  const m = mounted;
  const deck = deckId === 'first' ? must([...m.app().state.decks.values()][0]) : undefined;
  const id = deckId === 'first' ? deck?.id : deckId;
  await m.rerender(<StudyFilterPanel deckId={id} onStart={onStart} onClose={onClose} />);
  await flush();
  return { m, onStart, onClose, deckId: id, deckName: deck?.name };
}

const text = (m: Mounted, id: string) => byTestId(m, id)?.textContent ?? null;

async function selectValue(select: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

/** "Study 3 due" + "Practice all 5" → "3 due · 5 cards", the count a saved set shows. */
function customCounts(m: Mounted): string {
  const due = /\d+/.exec(text(m, 'study-filter-start-custom') ?? '')?.[0];
  const all = /\d+/.exec(text(m, 'study-filter-practice-custom') ?? '')?.[0];
  return `${due} due · ${all} cards`;
}

const tagChips = (m: Mounted) => [
  ...m.container.querySelectorAll<HTMLInputElement>(
    '[data-testid^="study-filter-category-option-"]',
  ),
];

describe('StudyFilterPanel', () => {
  it('opens on "Filter" with tags and states showing, and no study action until a choice', async () => {
    const { m, deckName, onClose } = await mount('first');
    const panel = must(byTestId(m, 'study-filter-panel'));
    expect(panel.getAttribute('aria-label')).toBe('Filter');
    expect(panel.querySelector('h2')?.textContent).toBe('Filter');
    expect(text(m, 'study-filter-scope')).toBe(deckName);
    // The old duplicated "Study this filter" label is gone, and nothing offers to study yet.
    expect(panel.textContent).not.toContain('Study this filter');
    expect(byTestId(m, 'study-filter-actions')).toBeNull();
    expect(byTestId(m, 'study-filter-start-custom')).toBeNull();
    // Tags show at once: no "Tags" toggle to open first.
    expect(byTestId(m, 'study-filter-category-toggle')).toBeNull();
    expect(tagChips(m).length).toBeGreaterThan(0);
    for (const kind of ['new', 'learning', 'due', 'leech']) {
      expect(byTestId(m, `study-filter-state-${kind}`)?.getAttribute('aria-pressed')).toBe('false');
    }
    expect(panel.textContent).toContain('More ways to study');
    // Nothing was ever answered, so the performance presets match no card and cannot practise.
    expect(text(m, 'study-filter-count-trouble-cards')).toBe('0 due · 0 cards');
    expect(byTestId<HTMLButtonElement>(m, 'study-filter-practice-trouble-cards')?.disabled).toBe(
      true,
    );
    expect(byTestId(m, 'study-sets-empty')).not.toBeNull();
    await click(byTestId(m, 'study-filter-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('with no deck selected, covers all decks and still offers the presets', async () => {
    const { m } = await mount(undefined);
    expect(text(m, 'study-filter-scope')).toBe('All decks');
    expect(byTestId(m, 'study-filter-start-custom')).toBeNull();
    expect(byTestId(m, 'study-filter-start-trouble-cards')).not.toBeNull();
    expect(byTestId(m, 'study-filter-start-failed-this-week')).not.toBeNull();
  });

  it('a state chip filters: study its due cards on schedule, or practise all of them', async () => {
    const { m, onStart, deckId } = await mount('first');
    await click(byTestId(m, 'study-filter-state-new'));
    expect(byTestId(m, 'study-filter-state-new')?.getAttribute('aria-pressed')).toBe('true');
    expect(text(m, 'study-filter-start-custom')).toMatch(/^Study [1-9]\d* due$/);
    expect(text(m, 'study-filter-practice-custom')).toMatch(/^Practice all [1-9]\d*$/);

    await click(byTestId(m, 'study-filter-start-custom'));
    expect(onStart).toHaveBeenLastCalledWith({
      label: 'New',
      filter: { deckIds: [deckId], states: ['new'] },
    });

    await click(byTestId(m, 'study-filter-practice-custom'));
    const practice = must(onStart.mock.lastCall?.[0]);
    expect(practice.label).toBe('New · practice');
    expect(practice.filter).toEqual({ deckIds: [deckId], states: ['new'] });
    expect(practice.session?.kind).toBe('practice');

    // Leech matches nothing in fresh samples: nothing to study or practise.
    await click(byTestId(m, 'study-filter-state-new'));
    await click(byTestId(m, 'study-filter-state-leech'));
    expect(text(m, 'study-filter-start-custom')).toBe('Study 0 due');
    expect(byTestId<HTMLButtonElement>(m, 'study-filter-start-custom')?.disabled).toBe(true);
    expect(byTestId<HTMLButtonElement>(m, 'study-filter-practice-custom')?.disabled).toBe(true);
    // Unchoosing everything hides the action row again.
    await click(byTestId(m, 'study-filter-state-leech'));
    expect(byTestId(m, 'study-filter-actions')).toBeNull();
  });

  it('a tag chip filters and names the session after the tag', async () => {
    const { m, onStart, deckId } = await mount('first');
    const chip = must(tagChips(m)[0]);
    const tagName = chip.dataset['testid']?.replace('study-filter-category-option-', '') ?? '';
    await click(chip);
    await click(byTestId(m, 'study-filter-start-custom'));
    expect(onStart).toHaveBeenLastCalledWith({
      label: tagName,
      filter: { deckIds: [deckId], categories: { mode: 'any', tags: [tagName] } },
    });
  });

  it('saves a filter as a study set, then studies, renames and deletes it', async () => {
    const { m, onStart, deckName, deckId } = await mount('first');
    await click(byTestId(m, 'study-filter-state-new'));
    const toggle = must(byTestId(m, 'study-filter-save-custom'));
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const name = must(byTestId<HTMLInputElement>(m, 'study-set-name-input'));
    // Named after what was chosen: the deck, then the state.
    expect(name.value).toBe(`${deckName} · New`);

    // A blank name cannot be saved.
    await typeInto(name, '   ');
    expect(byTestId<HTMLButtonElement>(m, 'study-set-save-confirm')?.disabled).toBe(true);

    await typeInto(name, 'Evening drill');
    await selectValue(must(byTestId<HTMLSelectElement>(m, 'study-set-mode-select')), 'practice');
    await click(byTestId(m, 'study-set-save-confirm'));
    await flush();
    expect(byTestId(m, 'study-set-save-form')).toBeNull();
    expect(text(m, 'study-set-name')).toBe('Evening drill');
    expect(text(m, 'study-set-mode')).toBe('Practice');
    expect(text(m, 'study-set-count')).toBe(customCounts(m));

    // The row says it starts a session: a visible "Study ▶" label inside the start button.
    const start = must(byTestId(m, 'study-set-start'));
    const label = must(byTestId(m, 'study-set-start-label'));
    expect(label.textContent).toBe('Study ▶');
    expect(start.contains(label)).toBe(true);
    await click(start);
    const started = must(onStart.mock.lastCall?.[0]);
    expect(started.label).toBe('Evening drill · practice');
    expect(started.filter).toEqual({ deckIds: [deckId], states: ['new'] });
    expect(started.session?.kind).toBe('practice');

    await click(byTestId(m, 'study-set-rename'));
    await typeInto(must(byTestId<HTMLInputElement>(m, 'study-set-rename-input')), 'Morning drill');
    await click(byTestId(m, 'study-set-rename-confirm'));
    await flush();
    expect(text(m, 'study-set-name')).toBe('Morning drill');

    const del = must(byTestId(m, 'study-set-delete'));
    await click(del);
    expect(del.textContent).toBe('Confirm delete');
    expect(byTestId(m, 'study-set-row')).not.toBeNull();
    await click(del);
    await flush();
    expect(byTestId(m, 'study-set-row')).toBeNull();
    expect(byTestId(m, 'study-sets-empty')).not.toBeNull();
  });

  it('studies an on-schedule set without a practice session', async () => {
    const { m, onStart } = await mount('first');
    await click(byTestId(m, 'study-filter-state-new'));
    await click(byTestId(m, 'study-filter-save-custom'));
    await typeInto(must(byTestId<HTMLInputElement>(m, 'study-set-name-input')), 'Due today');
    await click(byTestId(m, 'study-set-save-confirm'));
    await flush();
    expect(text(m, 'study-set-mode')).toBe('On schedule');
    await click(byTestId(m, 'study-set-start'));
    const started = must(onStart.mock.lastCall?.[0]);
    expect(started.label).toBe('Due today');
    expect(started.session).toBeUndefined();
  });
});

describe('StudyFilterPanel Back', () => {
  it('closes on Escape, which is what Android Back sends to an open ARIA dialog', async () => {
    const { m, onClose } = await mount('first');
    const panel = must(byTestId(m, 'study-filter-panel'));
    const { createBackButtonHandler, domBackButtonDeps } =
      await import('../src/layout/backButton.ts');
    const goToStudy = vi.fn();
    const back = createBackButtonHandler(domBackButtonDeps(() => false, goToStudy));
    expect(panel.getAttribute('role')).toBe('dialog');
    const inner = must(panel.querySelector('button, input, select'));
    await act(async () => {
      inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      expect(back()).toBe(true);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(goToStudy).not.toHaveBeenCalled();
  });
});
