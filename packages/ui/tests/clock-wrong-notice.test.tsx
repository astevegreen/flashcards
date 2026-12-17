// @vitest-environment happy-dom
// CS-06: the shell warns when this device has seen study times more than a day after its own clock
// (its clock is behind, or a synced device's clock is ahead), and the review is still recorded.
import {
  applyEventsWithDiff,
  createEmptyState,
  createEventFactory,
  createHlcState,
  type KnownEvent,
} from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellNotices } from '../src/layout/ShellNotices.tsx';
import {
  createMemoryStorage,
  createTestPlatform,
  mountWithApp,
  newCard,
  sampleEvents,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const FIVE_YEARS_MS = 5 * 365 * 24 * 60 * 60 * 1000;
// Generous: under coverage and a loaded PC the rating's replay can take over a second.
const WAIT = { timeout: 10_000 };

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
});

describe('the "device clock looks wrong" notice', () => {
  it("stays hidden while every study time is on or before this device's clock", async () => {
    mounted = await mountWithApp(<ShellNotices onSelectTab={() => undefined} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await act(async () => m.app().rateCard(newCard(m), 3, 1000));
    await vi.waitFor(() => expect(m.app().state.reviewsByCard.size).toBe(1), WAIT);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(byTestId(m, 'clock-wrong-notice')).toBeNull();
  });

  it('records a rating made with the clock years ahead, and shows the notice once it is fixed', async () => {
    const storage = createMemoryStorage();
    const platform = createTestPlatform(storage);
    const notices = <ShellNotices onSelectTab={() => undefined} />;
    mounted = await mountWithApp(notices, { platform, initialEvents: sampleEvents() });
    const first = mounted;
    // A rating made while the clock ran five years ahead is recorded, not dropped.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + FIVE_YEARS_MS);
    await act(async () => first.app().rateCard(newCard(first), 3, 1000));
    vi.useRealTimers();
    await vi.waitFor(() => expect(storage.appended.flat()).toHaveLength(1), WAIT);
    await first.unmount();

    // The clock is right again on the next launch, and the stored review is in the future.
    mounted = await mountWithApp(notices, {
      platform,
      initialEvents: [...sampleEvents(), ...storage.appended.flat()],
    });
    const m = mounted;
    expect(m.app().state.reviewsByCard.size).toBe(1);
    const notice = await vi.waitFor(() => {
      const el = byTestId(m, 'clock-wrong-notice');
      expect(el).not.toBeNull();
      return el;
    }, WAIT);
    expect(notice?.textContent).toContain('Your device clock looks wrong');
    const dismiss = [...(notice?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Dismiss',
    );
    await click(dismiss ?? null);
    expect(byTestId(m, 'clock-wrong-notice')).toBeNull();
  });

  it('shows a synced far-future review on load, and once dismissed not again next session', async () => {
    const storage = createMemoryStorage();
    const events = [...sampleEvents(), farReview()];
    const session = () =>
      mountWithApp(<ShellNotices onSelectTab={() => undefined} />, {
        platform: createTestPlatform(storage),
        initialEvents: events,
      });

    mounted = await session();
    const m = mounted;
    const notice = await vi.waitFor(() => {
      const el = byTestId(m, 'clock-wrong-notice');
      expect(el).not.toBeNull();
      return el;
    }, WAIT);
    await click(notice?.querySelector('button') ?? null);
    expect(byTestId(m, 'clock-wrong-notice')).toBeNull();
    await m.unmount();

    mounted = await session();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(byTestId(mounted, 'clock-wrong-notice')).toBeNull();
  });

  it('rescans when a backup restore brings in a far-future review', async () => {
    mounted = await mountWithApp(<ShellNotices onSelectTab={() => undefined} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(byTestId(m, 'clock-wrong-notice')).toBeNull();

    // What BackupsPanel's restore does: append the backup's events, then forget the undo history.
    await act(async () => {
      m.app().emitEvents([farReview()]);
      m.app().clearUndoStack();
    });
    await vi.waitFor(() => expect(byTestId(m, 'clock-wrong-notice')).not.toBeNull(), WAIT);
  });

  it('rescans when the collection is reset, so a stale notice goes', async () => {
    mounted = await mountWithApp(<ShellNotices onSelectTab={() => undefined} />, {
      initialEvents: [...sampleEvents(), farReview()],
    });
    const m = mounted;
    await vi.waitFor(() => expect(byTestId(m, 'clock-wrong-notice')).not.toBeNull(), WAIT);

    await act(async () => m.app().resetLocalData());
    await vi.waitFor(() => expect(byTestId(m, 'clock-wrong-notice')).toBeNull(), WAIT);
  });
});

/** A review recorded five years after this device's clock, on another device (a synced one). */
function farReview(): KnownEvent {
  const built = createEmptyState();
  applyEventsWithDiff(built, sampleEvents());
  const card = [...built.cards.values()].find((c) => !c.empty);
  const factory = createEventFactory('far', 0, createHlcState('far', 0));
  const at = Date.now() + FIVE_YEARS_MS;
  return factory.create(
    'ReviewRecorded',
    {
      review_id: 'far-review',
      card_id: card?.id ?? '',
      rating: 3,
      reviewed_at: at,
      tz_offset: 0,
      duration_ms: 1000,
      answer_mode: 'flip',
      fsrs_params_version: 0,
      resulting_due_at: at,
    },
    at,
  );
}
