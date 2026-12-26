// @vitest-environment happy-dom
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
} from '@flash/core';
import type { HapticFeedbackKind } from '@flash/platform';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import {
  advance,
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

function touchPointer(
  kind: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
): PointerEvent {
  return new PointerEvent(kind, {
    bubbles: true,
    pointerId: 7,
    pointerType: 'touch',
    button: 0,
    clientX: x,
    clientY: y,
  });
}

describe('Phase 3A tactile study loop', () => {
  it('fires flip, swipe_detent, rate, and session_complete haptics and shows the session summary', async () => {
    const startMs = Date.UTC(2026, 11, 5, 10, 0, 0);
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    vi.setSystemTime(startMs + 1_800_000);
    const factory = createEventFactory('dev-tactile', 0, createHlcState('dev-tactile', startMs));
    const deckId = 'deck-tactile-loop';
    const seed = [
      factory.create(
        'DeckCreated',
        {
          deck_id: deckId,
          name: 'Tactile Deck',
          note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
          language: 'ko',
          created_at: startMs,
        },
        startMs,
      ),
      factory.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(deckId, 'item-0'),
          deck_id: deckId,
          source_key: 'item-0',
          fields: { word: '바다', meaning: 'sea' },
          tags: ['nature'],
          created_order: 0,
        },
        startMs + 5,
      ),
    ];

    const cues: HapticFeedbackKind[] = [];
    const onDone = vi.fn();
    const mounted = await mountWithApp(<StudyScreen onOpenLibrary={onDone} />, {
      initialEvents: seed,
      platform: createTestPlatform(createMemoryStorage(), {
        haptics: { trigger: (cue) => cues.push(cue) },
      }),
    });

    try {
      await act(async () => mounted.app().setActiveDeckId(deckId));
      await flush();

      const tap = async (testId: string) => {
        const node = byTestId(mounted, testId);
        if (!node) throw new Error(`missing testId: ${testId}`);
        await click(node);
        await flush();
      };

      await tap('reveal-button');
      expect(cues).toContain('flip');

      const cardEl = byTestId(mounted, 'study-card');
      if (!cardEl) throw new Error('missing study-card');
      await act(async () => {
        cardEl.dispatchEvent(touchPointer('pointerdown', 220, 200));
        cardEl.dispatchEvent(touchPointer('pointermove', 165, 200));
      });
      expect(cardEl.dataset['swipeIntent']).toBe('good');
      expect(cardEl.dataset['swipeReady']).toBeUndefined();
      expect(cues.filter((c) => c === 'swipe_detent')).toHaveLength(0);

      await act(async () => {
        cardEl.dispatchEvent(touchPointer('pointermove', 140, 200));
        cardEl.dispatchEvent(touchPointer('pointermove', 130, 200));
      });
      expect(cardEl.dataset['swipeReady']).toBe('true');
      expect(byTestId(mounted, 'swipe-progress-bar')).not.toBeNull();
      expect(cues.filter((c) => c === 'swipe_detent')).toHaveLength(1);

      await act(async () => {
        cardEl.dispatchEvent(touchPointer('pointerup', 130, 200));
      });
      await flush();
      expect(cues).toContain('rate');
      // The card comes back in a few minutes, so the session isn't over yet.
      expect(cues).not.toContain('session_complete');

      // Wait for the learning card to come back, then graduate it.
      for (let m = 0; m < 15 && !byTestId(mounted, 'reveal-button'); m += 1) {
        await advance(60_000);
        await flush();
      }
      await tap('reveal-button');
      await tap('rate-easy');

      await vi.waitFor(async () => {
        await flush(1);
        expect(byTestId(mounted, 'onboarding-sync-prompt')).not.toBeNull();
      });
      await tap('onboarding-sync-dismiss');

      await vi.waitFor(async () => {
        await flush(1);
        expect(byTestId(mounted, 'session-summary')).not.toBeNull();
      });
      expect(
        Number(byTestId(mounted, 'session-reviewed-count')?.textContent),
      ).toBeGreaterThanOrEqual(1);
      expect(byTestId(mounted, 'session-retention-pct')?.textContent).toBe('100%');
      expect(byTestId(mounted, 'session-heatmap-7d')).not.toBeNull();
      expect(byTestId(mounted, 'session-done-btn')?.textContent).toBe('Done');
      expect(cues.filter((c) => c === 'session_complete')).toHaveLength(1);

      await tap('session-done-btn');
      expect(onDone).toHaveBeenCalledTimes(1);
    } finally {
      await teardownMounted(mounted);
      vi.useRealTimers();
    }
  }, 30_000);
});
