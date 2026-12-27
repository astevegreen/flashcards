import { useState } from 'react';
import { useApp } from '../state/AppContext.tsx';
import { loadSampleDecks, type SampleDecksLoaded } from './sampleDecks.ts';

const sampleDecks = (n: number) => `${n} sample ${n === 1 ? 'deck' : 'decks'}`;

function loadedMessage({ added, total }: SampleDecksLoaded): string {
  if (added === 0) return `You already have all ${sampleDecks(total)}, so nothing was added.`;
  const had = total - added;
  const message = `Added ${sampleDecks(added)}.`;
  return had > 0 ? `${message} You already had ${had}.` : message;
}

function removedMessage({ added, courseAdded }: SampleDecksLoaded): string {
  const message = `Removed ${sampleDecks(added)} again. You can still find them under Archived Decks.`;
  return courseAdded ? `${message} The sample course stays under Courses.` : message;
}

/** Settings › "Load Sample Decks": what it added is said right here, with an Undo. */
export function SampleDecksRow() {
  const { getState, getEventFactory, emitEvents } = useApp();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<SampleDecksLoaded | null>(null);

  const load = async () => {
    setBusy(true);
    setMessage(null);
    setLoaded(null);
    try {
      const result = await loadSampleDecks({ getState, getEventFactory, emitEvents });
      setMessage(loadedMessage(result));
      if (result.added > 0) setLoaded(result);
    } catch {
      setMessage('The sample decks could not be loaded, so nothing was added. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="sample-decks-row">
      <button
        type="button"
        disabled={busy}
        onClick={() => void load()}
        className="rounded-xl border border-[var(--border)] px-3 py-2 font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50"
      >
        Load Sample Decks
      </button>
      <output data-testid="sample-decks-message">{message}</output>
      {loaded && (
        <button
          type="button"
          data-testid="sample-decks-undo"
          onClick={() => {
            loaded.undo();
            setLoaded(null);
            setMessage(removedMessage(loaded));
          }}
          className="rounded-lg border border-[var(--border)] px-2.5 py-2 font-semibold hover:bg-[var(--surface-2)]"
        >
          Undo
        </button>
      )}
    </div>
  );
}
