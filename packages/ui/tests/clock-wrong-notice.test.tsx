// @vitest-environment happy-dom
// CS-06: the shell warns when this device has seen study times more than a day after its own clock
// (its clock is behind, or a synced device's clock is ahead), and the review is still recorded.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellNotices } from '../src/layout/ShellNotices.tsx';
import { mountWithApp, newCard, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const FIVE_YEARS_MS = 5 * 365 * 24 * 60 * 60 * 1000;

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
    await vi.waitFor(() => expect(m.app().state.reviewsByCard.size).toBe(1));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(byTestId(m, 'clock-wrong-notice')).toBeNull();
  });

  it("shows once a review is dated years after this device's clock, and dismisses", async () => {
    mounted = await mountWithApp(<ShellNotices onSelectTab={() => undefined} />, {
      initialEvents: sampleEvents(),
    });
    const m = mounted;
    // A rating made while the clock ran five years ahead is recorded, not dropped.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + FIVE_YEARS_MS);
    await act(async () => m.app().rateCard(newCard(m), 3, 1000));
    vi.useRealTimers();
    await vi.waitFor(() => expect(m.app().state.reviewsByCard.size).toBe(1));

    const notice = await vi.waitFor(() => {
      const el = byTestId(m, 'clock-wrong-notice');
      expect(el).not.toBeNull();
      return el;
    });
    expect(notice?.textContent).toContain('Your device clock looks wrong');
    const dismiss = [...(notice?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Dismiss',
    );
    await click(dismiss ?? null);
    expect(byTestId(m, 'clock-wrong-notice')).toBeNull();
  });
});
