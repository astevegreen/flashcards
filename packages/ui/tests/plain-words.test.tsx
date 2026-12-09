// @vitest-environment happy-dom
// The 8 Dec 2026 plain words: Stats says them with the precise term kept for tooltips and screen
// readers, Browse says "Hide from study", and the editor's style buttons carry their names.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BulkEditBar } from '../src/browse/BulkEditBar.tsx';
import { Explain } from '../src/components/Explain.tsx';
import { RichTextToolbar } from '../src/components/RichTextToolbar.tsx';
import { StatsScreen } from '../src/screens/StatsScreen.tsx';
import { mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('plain words', () => {
  it('Stats shows the plain word and keeps the precise term readable', async () => {
    mounted = await mountWithApp(<StatsScreen />, { initialEvents: sampleEvents() });
    const card = must(byTestId(mounted, 'stats-retention-card'));
    expect(card.getAttribute('aria-label')).toBe('Remembered (True retention)');
    const title = must(card.querySelector('h2 [title="True retention"]'));
    expect(title.firstChild?.textContent).toBe('Remembered');
    expect(title.querySelector('.sr-only')?.textContent).toBe(' (True retention)');
    const hardest = must(byTestId(mounted, 'stats-hardest-card'));
    expect(hardest.querySelector('[title="lapses"]')?.textContent).toBe('times forgotten (lapses)');
    expect(hardest.querySelector('[title="stability"]')?.textContent).toBe(
      'memory strength (stability)',
    );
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
