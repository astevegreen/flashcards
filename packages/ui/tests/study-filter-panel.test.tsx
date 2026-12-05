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

describe('StudyFilterPanel', () => {
  it('scopes to the Study deck and offers "Study this filter" plus the presets', async () => {
    const { m, deckName, onClose } = await mount('first');
    expect(text(m, 'study-filter-scope')).toBe(deckName);
    expect(byTestId(m, 'study-filter-start-custom')).not.toBeNull();
    expect(text(m, 'study-filter-count-custom')).toMatch(/^\d+ due · [1-9]\d* cards$/);
    // Nothing was ever answered, so the performance presets match no card and cannot practise.
    expect(text(m, 'study-filter-count-trouble-cards')).toBe('0 due · 0 cards');
    expect(byTestId<HTMLButtonElement>(m, 'study-filter-practice-trouble-cards')?.disabled).toBe(
      true,
    );
    expect(byTestId(m, 'study-sets-empty')).not.toBeNull();
    await click(byTestId(m, 'study-filter-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('with no deck selected, covers all decks and offers only the presets', async () => {
    const { m } = await mount(undefined);
    expect(text(m, 'study-filter-scope')).toBe('All decks');
    expect(byTestId(m, 'study-filter-start-custom')).toBeNull();
    expect(byTestId(m, 'study-filter-start-trouble-cards')).not.toBeNull();
    expect(byTestId(m, 'study-filter-start-failed-this-week')).not.toBeNull();
  });

  it('starts the filter on schedule, or as a practice session', async () => {
    const { m, onStart, deckId } = await mount('first');
    await click(byTestId(m, 'study-filter-start-custom'));
    expect(onStart).toHaveBeenLastCalledWith({
      label: 'Study this filter',
      filter: { deckIds: [deckId] },
    });

    await click(byTestId(m, 'study-filter-practice-custom'));
    const practice = must(onStart.mock.lastCall?.[0]);
    expect(practice.label).toBe('Study this filter · practice');
    expect(practice.filter).toEqual({ deckIds: [deckId] });
    expect(practice.session?.kind).toBe('practice');
  });

  it('saves a filter as a study set, then studies, renames and deletes it', async () => {
    const { m, onStart, deckName, deckId } = await mount('first');
    const toggle = must(byTestId(m, 'study-filter-save-custom'));
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const name = must(byTestId<HTMLInputElement>(m, 'study-set-name-input'));
    // Named after what was chosen: here only the deck.
    expect(name.value).toBe(deckName);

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
    expect(text(m, 'study-set-count')).toBe(text(m, 'study-filter-count-custom'));

    // The row says it starts a session: a visible "Study ▶" label inside the start button.
    const start = must(byTestId(m, 'study-set-start'));
    const label = must(byTestId(m, 'study-set-start-label'));
    expect(label.textContent).toBe('Study ▶');
    expect(start.contains(label)).toBe(true);
    await click(start);
    const started = must(onStart.mock.lastCall?.[0]);
    expect(started.label).toBe('Evening drill · practice');
    expect(started.filter).toEqual({ deckIds: [deckId] });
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
