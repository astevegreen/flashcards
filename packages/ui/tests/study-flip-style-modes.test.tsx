// @vitest-environment happy-dom
// "Turn the card" on cloze and listen cards: a middle side hides the front (kept mounted) and the
// last side shows everything. A typed cloze keeps adding below, like typed, choice and draw: its
// front holds the learner's own answer and its feedback.
import {
  createEventFactory,
  createHlcState,
  deriveNoteId,
  type FlashEvent,
  type Layout,
  type NoteType,
} from '@flash/core';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import { FLIP_STYLE_KEY } from '../src/study/revealSteps.ts';
import { flush, mountWithApp, must, type Mounted } from './helpers/app-harness.tsx';
import { resetLaunchCheck, whenLaunchCheckDone } from './helpers/launch-check.ts';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

vi.mock('../src/sources/launchSourceCheck.ts', async (importOriginal) =>
  (await import('./helpers/launch-check.ts')).trackLaunchCheck(await importOriginal()),
);

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);
const FIELDS = ['text', 'meaning', 'notes'];

/** One deck per layout, each with its own note type and one note with every field filled. */
function turnEvents(): FlashEvent[] {
  const f = createEventFactory('dev-turn', 0, createHlcState('dev-turn', T0));
  const kinds: [string, Partial<Layout>][] = [
    ['cloze', { answer_mode: 'cloze' }],
    ['typed-cloze', { answer_mode: 'cloze', cloze_typed: true }],
    ['listen', { answer_mode: 'listen' }],
  ];
  const events: FlashEvent[] = [];
  kinds.forEach(([kind, over], i) => {
    const noteType: NoteType = {
      id: `nt-${kind}`,
      name: kind,
      fields: FIELDS.map((key, j) => ({
        key,
        label: key,
        kind: 'text' as const,
        lang: j === 0 ? 'ko' : 'en',
        ...(j === 0 ? { sortKey: true } : {}),
      })),
    };
    const layout: Layout = {
      id: `layout:${kind}`,
      note_type_id: noteType.id,
      name: kind,
      front_fields: ['text'],
      reveal_steps: [['meaning'], ['notes']],
      answer_mode: 'flip',
      hide_furigana_on_front: false,
      enabled: true,
      ...over,
    };
    events.push(
      f.create('NoteTypeChanged', { note_type: noteType }, T0),
      f.create('LayoutChanged', { layout }, T0),
      f.create(
        'DeckCreated',
        {
          deck_id: `deck-${kind}`,
          name: kind,
          note_type_id: noteType.id,
          language: 'ko',
          created_at: T0,
        },
        T0 + i,
      ),
      f.create(
        'NoteUpserted',
        {
          note_id: deriveNoteId(`deck-${kind}`, 'n1'),
          deck_id: `deck-${kind}`,
          source_key: 'n1',
          fields: { text: '{{c1::학교}}에 가요', meaning: 'I go to school', notes: 'A place word' },
          tags: [],
          created_order: 0,
        },
        T0 + i,
      ),
    );
  });
  return events;
}

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  resetLaunchCheck();
  localStorage.removeItem(FLIP_STYLE_KEY);
});

/**
 * Study in Turn mode on `deckId`, once the launch check is done and the card's first face is in
 * the DOM: cloze, listen and the typed panel are lazy chunks, slow to arrive on a loaded CI runner.
 */
async function mountTurnStudy(deckId: string, firstFace: string): Promise<Mounted> {
  localStorage.setItem(FLIP_STYLE_KEY, 'turn');
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    initialEvents: turnEvents(),
  });
  const m = mounted;
  await whenLaunchCheckDone(10_000);
  await act(async () => m.app().setActiveDeckId(deckId));
  await vi.waitFor(
    async () => {
      await flush(1);
      must(byTestId(m, firstFace), firstFace);
    },
    { timeout: 10_000, interval: 20 },
  );
  return m;
}

/** In the DOM and not inside a `hidden` element. */
const shown = (m: Mounted, id: string) => {
  const el = byTestId(m, id);
  return el !== null && el.closest('[hidden]') === null;
};
const mountedButHidden = (m: Mounted, id: string) => {
  const el = byTestId(m, id);
  return el !== null && el.closest('[hidden]') !== null;
};

async function flip(): Promise<void> {
  await pressKey(' ');
  await flush();
}

describe('Turn the card on cloze and listen cards', () => {
  it('cloze: side 2 hides the front but keeps it mounted; the last side shows everything', async () => {
    const m = await mountTurnStudy('deck-cloze', 'cloze-blank-c1');
    expect(shown(m, 'front-field-text')).toBe(true);
    expect(byTestId(m, 'cloze-blank-c1')).not.toBeNull();

    await flip();
    expect(mountedButHidden(m, 'front-field-text')).toBe(true);
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(byTestId(m, 'back-field-notes')).toBeNull();
    expect(byTestId(m, 'reveal-more-button')?.textContent).toBe('Next side (2/3) · Space');

    await flip();
    expect(shown(m, 'front-field-text')).toBe(true);
    expect(byTestId(m, 'cloze-revealed-c1')).not.toBeNull();
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(shown(m, 'back-field-notes')).toBe(true);
    expect(byTestId(m, 'card-extras-panel')).not.toBeNull();
  }, 30_000);

  it('listen: side 2 hides the audio prompt and the repeated front', async () => {
    const m = await mountTurnStudy('deck-listen', 'listen-prompt');
    expect(shown(m, 'listen-prompt')).toBe(true);

    await flip();
    expect(mountedButHidden(m, 'listen-prompt')).toBe(true);
    expect(byTestId(m, 'back-front-field-text')).toBeNull();
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(byTestId(m, 'back-field-notes')).toBeNull();

    await flip();
    expect(shown(m, 'listen-prompt')).toBe(true);
    expect(shown(m, 'back-front-field-text')).toBe(true);
    expect(shown(m, 'back-field-notes')).toBe(true);
  }, 30_000);

  it('typed cloze keeps adding below: the typed answer and its feedback stay on screen', async () => {
    const m = await mountTurnStudy('deck-typed-cloze', 'typed-answer-input');
    const form = must(byTestId(m, 'typed-answer-input')?.closest('form'), 'the typed answer form');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(shown(m, 'front-field-text')).toBe(true);
    expect(shown(m, 'typed-answer-feedback')).toBe(true);
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(byTestId(m, 'reveal-more-button')?.textContent).toBe('Reveal more (1/2) · Space');

    await flip();
    expect(shown(m, 'front-field-text')).toBe(true);
    expect(shown(m, 'typed-answer-feedback')).toBe(true);
    expect(shown(m, 'back-field-notes')).toBe(true);
  }, 30_000);

  it('typed cloze revealed without typing still adds below', async () => {
    const m = await mountTurnStudy('deck-typed-cloze', 'typed-answer-input');
    expect(byTestId(m, 'typed-answer-input')).not.toBeNull();
    await flip();
    expect(shown(m, 'front-field-text')).toBe(true);
    expect(shown(m, 'typed-answer-panel')).toBe(true);
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(byTestId(m, 'card-reveal-hint')?.textContent).toBe('Tap for more •••');
  }, 30_000);

  // Pinned (#233): the turn follows the layout's `cloze_typed`, not the switch on the card.
  it('cloze switched to typing on the card, revealed before typing, still turns', async () => {
    const m = await mountTurnStudy('deck-cloze', 'cloze-blank-c1');
    await click(byTestId(m, 'cloze-toggle-typed'));
    await vi.waitFor(
      async () => {
        await flush(1);
        must(byTestId(m, 'typed-answer-input'), 'the typed input');
      },
      { timeout: 10_000, interval: 20 },
    );

    // A tap on the card: pointer down and up in the same place.
    const card = must(byTestId(m, 'study-card'), 'the card');
    await act(async () => {
      for (const type of ['pointerdown', 'pointerup']) {
        card.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            button: 0,
            clientX: 9,
            clientY: 9,
          }),
        );
      }
    });
    await flush();

    expect(mountedButHidden(m, 'front-field-text')).toBe(true);
    expect(mountedButHidden(m, 'typed-answer-panel')).toBe(true);
    expect(shown(m, 'back-field-meaning')).toBe(true);
    expect(byTestId(m, 'reveal-more-button')?.textContent).toBe('Next side (2/3) · Space');

    await flip();
    expect(shown(m, 'front-field-text')).toBe(true);
    expect(shown(m, 'typed-answer-panel')).toBe(true);
    expect(shown(m, 'back-field-notes')).toBe(true);
  }, 30_000);
});
