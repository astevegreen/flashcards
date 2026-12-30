// @vitest-environment happy-dom
// The 8 Dec 2026 plain words: Stats says them with the precise term kept for tooltips and screen
// readers, Browse says "Hide from study", and the editor's style buttons carry their names.
import type { AnkiImportResult } from '@flash/core/anki';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BulkEditBar } from '../src/browse/BulkEditBar.tsx';
import { Explain } from '../src/components/Explain.tsx';
import { RichTextToolbar } from '../src/components/RichTextToolbar.tsx';
import { describeAnkiImport, describeAnkiPreview } from '../src/import/AnkiImportPanel.tsx';
import { StatsScreen } from '../src/screens/StatsScreen.tsx';
import { setBrowseFilter } from '../src/study/filterStore.ts';
import { LeechAutoSuspendSetting } from '../src/study/LeechSettings.tsx';
import { StudyFilterPanel } from '../src/study/StudyFilterPanel.tsx';
import { mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('plain words', () => {
  it('Stats shows the plain word and keeps the precise term readable', async () => {
    mounted = await mountWithApp(<StatsScreen onStudyDeck={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const card = must(byTestId(mounted, 'stats-retention-card'));
    expect(card.getAttribute('aria-label')).toBe('Remembered (True retention)');
    const title = must(card.querySelector('h2 [title="True retention"]'));
    expect(title.firstChild?.textContent).toBe('Remembered');
    expect(title.querySelector('.sr-only')?.textContent).toBe(' (True retention)');
    const hardest = must(byTestId(mounted, 'stats-hardest-card'));
    expect(hardest.querySelector('[title="stability"]')?.textContent).toBe(
      'memory strength (stability)',
    );
  });

  it('Hardest cards lists only missed cards, most missed first, and says how often', async () => {
    mounted = await mountWithApp(<StatsScreen onStudyDeck={() => {}} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    expect(byTestId(m, 'stats-hardest-empty')?.textContent).toBe('No missed cards here yet.');
    const [once, twice, known] = [...m.app().state.cards.values()].map((c) => c.id);
    for (const [id, rating] of [
      [once, 1],
      [twice, 1],
      [twice, 1],
      [known, 4],
    ] as const) {
      const card = must(m.app().state.cards.get(must(id, 'a card id')), 'a card');
      await act(async () => {
        await m.app().rateCard(card, rating, 1000);
      });
    }
    const rows = [...must(byTestId(m, 'stats-hardest-list')).querySelectorAll('li')];
    expect(rows.map((li) => li.dataset['cardId'])).toEqual([twice, once]);
    expect(rows[0]?.textContent).toContain('missed 2 times');
    expect(rows[1]?.textContent).toContain('missed 1 time ');
  });

  it('the bulk bar hides cards from study and shows them again', async () => {
    const events = sampleEvents();
    const noteId = events.flatMap((e) =>
      e.type === 'NoteUpserted' ? [(e.payload as { note_id: string }).note_id] : [],
    )[0];
    mounted = await mountWithApp(
      <BulkEditBar noteIds={[must(noteId, 'a note')]} showingArchived={false} onClear={vi.fn()} />,
      { initialEvents: events },
    );
    const message = () => byTestId(mounted as Mounted, 'bulk-message')?.textContent;
    const hide = must(byTestId(mounted, 'bulk-suspend'));
    expect(hide.textContent).toBe('Hide from study');
    await click(hide);
    expect(message()).toBe('Hid 1 note from study.');
    const show = must(byTestId(mounted, 'bulk-unsuspend'));
    expect(show.textContent).toBe('Show in study');
    await click(show);
    expect(message()).toBe('Returned 1 note to study.');
  });

  it('a state carried over from Browse is named "Hidden from study" in the Study filter', async () => {
    setBrowseFilter({ states: ['suspended'] });
    try {
      mounted = await mountWithApp(
        <StudyFilterPanel deckId={undefined} onStart={vi.fn()} onClose={vi.fn()} />,
        { initialEvents: sampleEvents() },
      );
      const chip = must(byTestId(mounted, 'study-filter-state-suspended'));
      expect(chip.textContent).toBe('Hidden from study');
      expect(chip.getAttribute('aria-pressed')).toBe('true');
      // The other chips keep their plain capitalised names.
      expect(byTestId(mounted, 'study-filter-state-leech')?.textContent).toBe('Leech');
    } finally {
      setBrowseFilter({});
    }
  });

  it('Auto-hide leeches says hide, not suspend', async () => {
    mounted = await mountWithApp(<LeechAutoSuspendSetting />);
    const row = must(mounted.container.querySelector('label'));
    expect(row.textContent).toContain('Auto-hide leeches');
    expect(row.textContent).toContain('Hide a card from study once you have forgotten it');
    expect(row.textContent).toContain('show them in study again from Library');
    expect(row.textContent?.toLowerCase()).not.toContain('suspend');
  });

  it('the Anki import preview and result say suspended cards are hidden from study', () => {
    const result = {
      summary: {
        notes: 2,
        decks: 1,
        newDecks: 1,
        changedNotes: 2,
        noteTypes: 1,
        media: 0,
        suspended: 3,
        reviews: 0,
        skippedReviews: {},
      },
      events: [],
      deckIds: [],
    } as unknown as AnkiImportResult;
    const state = { decks: new Map() } as unknown as Parameters<typeof describeAnkiPreview>[1];
    expect(describeAnkiPreview(result, state)).toContain(
      '3 cards suspended in Anki will be hidden from study.',
    );
    expect(describeAnkiImport(result, false)).toContain(
      'Hid 3 cards from study, as suspended in Anki.',
    );
  });

  it('the text style buttons show their names', async () => {
    mounted = await mountWithApp(<RichTextToolbar fieldKey="word" onApply={vi.fn()} />);
    const names = [...mounted.container.querySelectorAll('button')].map((b) => b.textContent);
    expect(names).toEqual(['Bold', 'Italic', 'Red', 'Orange', 'Green', 'Blue', 'Purple']);
  });

  it('"?" is a native disclosure that names its term', async () => {
    mounted = await mountWithApp(<Explain term="FSRS">Smart scheduling.</Explain>);
    const summary = must(mounted.container.querySelector('details > summary'));
    expect(summary.getAttribute('aria-label')).toBe('What does "FSRS" mean?');
    expect(mounted.container.querySelector('details > p')?.textContent).toBe('Smart scheduling.');
  });
});
