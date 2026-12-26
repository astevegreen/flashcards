// @vitest-environment happy-dom
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
} from '@flash/core';
import type { HapticFeedbackKind } from '@flash/platform';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import {
  advance,
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
const DECK = 'deck-tactile-loop';

function oneCardEvents(): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'Tactile',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: T0,
      },
      T0,
    ),
    f.create(
      'NoteUpserted',
      {
        note_id: deriveNoteId(DECK, 'n0'),
        deck_id: DECK,
        source_key: 'n0',
        fields: { word: '바다', meaning: 'sea' },
        tags: [],
        created_order: 0,
      },
      T0 + 1,
    ),
  ];
}

function pointerEvt(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  clientX: number,
  clientY: number,
): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    pointerId: 1,
    pointerType: 'touch',
    button: 0,
    clientX,
    clientY,
  });
}

let mounted: Mounted | undefined;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(T0 + 60 * 60 * 1000);
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  vi.useRealTimers();
});

async function pressId(m: Mounted, id: string): Promise<void> {
  const el = byTestId(m, id);
  if (!el) throw new Error(`no ${id}`);
  await click(el);
  await flush();
}

describe('Phase 3A tactile study loop (haptics, swipe detent, session-complete summary)', () => {
  it('fires flip, swipe_detent, rate, and session_complete haptics and renders the session summary', async () => {
    const triggered: HapticFeedbackKind[] = [];
    const onOpenLibrary = vi.fn();
    mounted = await mountWithApp(<StudyScreen onOpenLibrary={onOpenLibrary} />, {
      initialEvents: oneCardEvents(),
      platform: createTestPlatform(createMemoryStorage(), {
        haptics: {
          trigger: (kind) => triggered.push(kind),
        },
      }),
    });
    const m = mounted;
    await act(async () => m.app().setActiveDeckId(DECK));
    await flush();

    // 1. Reveal card -> fires 'flip'
    await pressId(m, 'reveal-button');
    expect(triggered).toContain('flip');

    // 2. Drag left past commit threshold (72 px) -> shows swipe-ready detent and fires swipe_detent once
    const card = byTestId(m, 'study-card');
    if (!card) throw new Error('missing study-card');
    await act(async () => {
      card.dispatchEvent(pointerEvt('pointerdown', 200, 200));
      card.dispatchEvent(pointerEvt('pointermove', 145, 200));
    });
    expect(card.dataset['swipeIntent']).toBe('good');
    expect(card.dataset['swipeReady']).toBeUndefined();
    expect(triggered.filter((k) => k === 'swipe_detent')).toHaveLength(0);

    await act(async () => {
      card.dispatchEvent(pointerEvt('pointermove', 120, 200));
      card.dispatchEvent(pointerEvt('pointermove', 110, 200));
    });
    expect(card.dataset['swipeReady']).toBe('true');
    expect(byTestId(m, 'swipe-progress-bar')).not.toBeNull();
    expect(triggered.filter((k) => k === 'swipe_detent')).toHaveLength(1);

    // 3. Release -> rates Easy/Good via swipe, then finish any remaining intraday step
    await act(async () => {
      card.dispatchEvent(pointerEvt('pointerup', 110, 200));
    });
    await flush();
    expect(triggered).toContain('rate');

    for (let i = 0; i < 10 && byTestId(m, 'reveal-button'); i += 1) {
      await pressId(m, 'reveal-button');
      await pressId(m, 'rate-easy');
      for (let s = 0; s < 15; s += 1) await advance(60_000);
      await flush();
    }

    // Dismiss the one-time sync prompt so the upgraded session-complete summary appears
    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'onboarding-sync-prompt')).not.toBeNull();
    });
    await pressId(m, 'onboarding-sync-dismiss');

    await vi.waitFor(async () => {
      await flush(1);
      expect(byTestId(m, 'session-summary')).not.toBeNull();
    });
    expect(Number(byTestId(m, 'session-reviewed-count')?.textContent)).toBeGreaterThanOrEqual(1);
    expect(byTestId(m, 'session-retention-pct')?.textContent).toBe('100%');
    expect(byTestId(m, 'session-heatmap-7d')).not.toBeNull();
    expect(byTestId(m, 'session-done-btn')?.textContent).toBe('Done');
    expect(triggered).toContain('session_complete');

    await pressId(m, 'session-done-btn');
    expect(onOpenLibrary).toHaveBeenCalledTimes(1);
  }, 30_000);
});
