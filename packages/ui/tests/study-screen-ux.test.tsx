// @vitest-environment happy-dom
// Study screen UX batch (owner, 8 Dec 2026): one ask per app session (sync prompt, then swipe
// guide, then the deck language offer; the swipe guide first on a phone's very first study
// session, owner 9 Dec 2026) with "All caught up" waiting for the sync prompt; Edit in
// a ⋯ menu below 400 px; a first-use hint under "Reveal more"; words on the count chips on touch
// devices; the landscape rating column only when it holds something; a compact Listen prompt.
import {
  BUILTIN_NOTE_TYPE_IDS,
  createEventFactory,
  createHlcState,
  deriveNoteId,
  replayAllEvents,
  type FlashEvent,
} from '@flash/core';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ONBOARDING_KV_KEY } from '../src/onboarding/onboardingState.ts';
import { LibraryScreen } from '../src/screens/LibraryScreen.tsx';
import { StudyScreen } from '../src/screens/StudyScreen.tsx';
import {
  canShowAsk,
  markAskShown,
  mayShowAsk,
  putAskFirst,
  releaseAsk,
  setAskWanted,
} from '../src/state/sessionAsks.ts';
import { listenAnswerMode } from '../src/study/answerModes/ListenMode.tsx';
import { RatingBar } from '../src/study/RatingBar.tsx';
import { REVEAL_MORE_HINT_KEY } from '../src/study/revealMoreHint.ts';
import {
  createMemoryStorage,
  createTestPlatform,
  flush,
  mountWithApp,
  must,
  sampleEvents,
  type MemoryStorage,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, pressKey, teardownMounted } from './helpers/mounted-dom.ts';

const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
const DECK = 'deck-ux';

/** One Korean vocabulary card, so a session is one rating long. */
function oneCardDeck(): FlashEvent[] {
  const f = createEventFactory('dev-a', 0, createHlcState('dev-a', T0));
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: DECK,
        name: 'UX',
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
        fields: { word: '사과', meaning: 'apple' },
        tags: [],
        created_order: 0,
      },
      T0 + 1,
    ),
  ];
}

/**
 * `events` plus a review answered "Again" before this app session: the device studied before, so
 * this is not its first study session, and the card is due again.
 */
function studiedBefore(events: FlashEvent[]): FlashEvent[] {
  const card = must([...replayAllEvents(events).cards.values()][0]);
  const f = createEventFactory('earlier', 0, createHlcState('earlier', T0 + 5));
  const review = f.create(
    'ReviewRecorded',
    {
      review_id: 'earlier-review',
      card_id: card.id,
      rating: 1,
      reviewed_at: T0 + 5,
      tz_offset: 0,
      duration_ms: 1200,
      answer_mode: 'flip',
      fsrs_params_version: 0,
      resulting_due_at: T0 + 60_000,
    },
    T0 + 5,
  );
  return [...events, review];
}

/** A Sentence deck in English holding Korean text: the Library offers to set its language. */
function mislabelledSentenceDeck(): FlashEvent[] {
  const f = createEventFactory('other', 0, createHlcState('other', T0));
  return [
    f.create(
      'DeckCreated',
      {
        deck_id: 'sentences',
        name: 'Sentences',
        note_type_id: BUILTIN_NOTE_TYPE_IDS.SENTENCE,
        language: 'en-US',
      },
      T0,
    ),
    f.create(
      'NoteUpserted',
      {
        note_id: 'n1',
        deck_id: 'sentences',
        source_key: 'r1',
        fields: { sentence: '저는 학생이에요.', translation: 'I am a student.' },
      },
      T0 + 1,
    ),
  ];
}

/** Makes the device's primary pointer coarse (a phone) or fine (a PC). */
function setPointer(coarse: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: coarse && query.includes('coarse'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

/** The sync prompt was already answered on this device, so it wants no session. */
function syncAnswered(storage: MemoryStorage): void {
  storage.kv.set(ONBOARDING_KV_KEY, { status: 'completed', at: T0, syncPrompt: 'dismissed' });
}

let mounted: Mounted | undefined;
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
});

async function mountStudy(storage: MemoryStorage, events = oneCardDeck()): Promise<Mounted> {
  mounted = await mountWithApp(<StudyScreen onOpenLibrary={() => {}} />, {
    platform: createTestPlatform(storage),
    initialEvents: events,
  });
  const m = mounted;
  if (m.app().state.decks.has(DECK)) await act(async () => m.app().setActiveDeckId(DECK));
  await flush();
  return m;
}

const waitForId = (m: Mounted, id: string) =>
  vi.waitFor(async () => {
    await flush(1);
    expect(byTestId(m, id)).not.toBeNull();
  });

/** Reveals and rates the only card, so the session is finished. */
async function finishSession(m: Mounted): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  });
  await flush();
  await click(must(byTestId(m, 'rate-easy')));
  await flush();
}

describe('one ask per app session', () => {
  it('orders the asks and keeps the session for the first one shown', () => {
    const key = {};
    setAskWanted(key, 'sync', true);
    expect(mayShowAsk(key, 'sync')).toBe(true);
    expect(mayShowAsk(key, 'swipe')).toBe(false);
    expect(mayShowAsk(key, 'language')).toBe(false);

    setAskWanted(key, 'sync', false);
    setAskWanted(key, 'swipe', true);
    expect(mayShowAsk(key, 'swipe')).toBe(true);
    expect(mayShowAsk(key, 'language')).toBe(false);

    // A lower ask cannot claim the session while a higher one wants it.
    markAskShown(key, 'language');
    expect(mayShowAsk(key, 'language')).toBe(false);

    markAskShown(key, 'swipe');
    // The sync prompt wanting a session now waits for a later one.
    setAskWanted(key, 'sync', true);
    expect(mayShowAsk(key, 'sync')).toBe(false);
    expect(mayShowAsk(key, 'swipe')).toBe(true);
    // Another storage object is another session.
    expect(mayShowAsk({}, 'language')).toBe(true);
    expect(canShowAsk({ wanted: {} }, 'language')).toBe(true);
  });

  it('a released ask holds the session no more, but may still show if it stays free', () => {
    const key = {};
    setAskWanted(key, 'sync', true);
    releaseAsk(key, 'sync');
    expect(mayShowAsk(key, 'swipe')).toBe(true);
    setAskWanted(key, 'sync', true);
    expect(mayShowAsk(key, 'language')).toBe(true);
    expect(mayShowAsk(key, 'sync')).toBe(true);
  });

  it('putAskFirst puts one ask ahead for this session only, and only before any ask showed', () => {
    const key = {};
    setAskWanted(key, 'sync', true);
    setAskWanted(key, 'swipe', true);
    putAskFirst(key, 'swipe');
    expect(mayShowAsk(key, 'swipe')).toBe(true);
    expect(mayShowAsk(key, 'sync')).toBe(false);
    // The others keep their order behind it.
    setAskWanted(key, 'swipe', false);
    expect(mayShowAsk(key, 'sync')).toBe(true);
    expect(mayShowAsk(key, 'language')).toBe(false);
    // Another session starts from the usual order.
    const next = {};
    setAskWanted(next, 'sync', true);
    setAskWanted(next, 'swipe', true);
    expect(mayShowAsk(next, 'swipe')).toBe(false);
    // Once an ask showed, the order no longer matters.
    markAskShown(next, 'sync');
    putAskFirst(next, 'swipe');
    expect(mayShowAsk(next, 'swipe')).toBe(false);
  });

  it("touch, the device's first study session: the swipe guide goes first, the sync prompt waits", async () => {
    setPointer(true);
    const storage = createMemoryStorage();
    const m = await mountStudy(storage);
    await waitForId(m, 'swipe-guide');
    expect(mayShowAsk(storage, 'sync')).toBe(false);

    // Rating the cards keeps it the first session: "All caught up", and no sync prompt.
    await finishSession(m);
    await vi.waitFor(async () => {
      await flush(1);
      expect(m.container.textContent).toContain('All caught up for today!');
    });
    expect(byTestId(m, 'onboarding-sync-prompt')).toBeNull();
  }, 30_000);

  it('touch, a later session: the swipe guide waits for the sync prompt, which takes the session', async () => {
    setPointer(true);
    const m = await mountStudy(createMemoryStorage(), studiedBefore(oneCardDeck()));
    await flush(5);
    expect(byTestId(m, 'study-card')).not.toBeNull();
    expect(byTestId(m, 'swipe-guide')).toBeNull();

    await finishSession(m);
    await waitForId(m, 'onboarding-sync-prompt');
    expect(byTestId(m, 'swipe-guide')).toBeNull();
  }, 30_000);

  it('touch: with the sync prompt answered, the swipe guide shows and keeps the session', async () => {
    setPointer(true);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    const m = await mountStudy(storage);
    await waitForId(m, 'swipe-guide');
    expect(mayShowAsk(storage, 'swipe')).toBe(true);
    expect(mayShowAsk(storage, 'language')).toBe(false);
    expect(mayShowAsk(storage, 'sync')).toBe(false);
  }, 30_000);

  it('the sync prompt stands in for "All caught up" until it is answered', async () => {
    setPointer(false);
    const m = await mountStudy(createMemoryStorage());
    await finishSession(m);
    await waitForId(m, 'onboarding-sync-prompt');
    expect(m.container.textContent).not.toContain('All caught up for today!');

    await click(must(byTestId(m, 'onboarding-sync-dismiss')));
    await vi.waitFor(async () => {
      await flush(1);
      expect(m.container.textContent).toContain('All caught up for today!');
    });
    expect(byTestId(m, 'onboarding-sync-prompt')).toBeNull();
  }, 30_000);

  it('the Library language offer waits while a higher ask wants or holds the session', async () => {
    const storage = createMemoryStorage();
    setAskWanted(storage, 'sync', true);
    mounted = await mountWithApp(createElement(LibraryScreen, { onStudyDeck: () => undefined }), {
      platform: createTestPlatform(storage),
      initialEvents: mislabelledSentenceDeck(),
    });
    const m = mounted;
    await flush(5);
    expect(byTestId(m, 'deck-language-offer-sentences')).toBeNull();

    await act(async () => setAskWanted(storage, 'sync', false));
    await waitForId(m, 'deck-language-offer-sentences');
    // Shown, so it keeps the session even if the sync prompt wants one again.
    await act(async () => setAskWanted(storage, 'sync', true));
    await flush();
    expect(byTestId(m, 'deck-language-offer-sentences')).not.toBeNull();
    expect(mayShowAsk(storage, 'sync')).toBe(false);
  }, 30_000);

  it('opened with nothing to study, the sync prompt holds nothing: the language offer shows', async () => {
    setPointer(false);
    const deck = mislabelledSentenceDeck();
    const f = createEventFactory('suspend', 0, createHlcState('suspend', T0 + 10));
    const suspended = [...replayAllEvents(deck).cards.values()].map((c) =>
      f.create('CardSuspended', { card_id: c.id }, T0 + 10),
    );
    const storage = createMemoryStorage();
    mounted = await mountWithApp(
      <>
        <StudyScreen onOpenLibrary={() => {}} />
        <LibraryScreen onStudyDeck={() => undefined} />
      </>,
      { platform: createTestPlatform(storage), initialEvents: [...deck, ...suspended] },
    );
    const m = mounted;
    expect(byTestId(m, 'study-card')).toBeNull();
    await waitForId(m, 'deck-language-offer-sentences');
    expect(byTestId(m, 'onboarding-sync-prompt')).toBeNull();
    expect(mayShowAsk(storage, 'sync')).toBe(false);
  }, 30_000);

  it('touch: a study session left before "All caught up" releases the session for the swipe guide', async () => {
    setPointer(true);
    const storage = createMemoryStorage();
    const m = await mountStudy(storage, studiedBefore(sampleEvents()));
    await flush(5);
    expect(byTestId(m, 'study-card')).not.toBeNull();
    expect(byTestId(m, 'swipe-guide')).toBeNull();

    // Off to another tab with cards still due: the prompt cannot come this time.
    await m.rerender(<div />);
    await flush();
    expect(mayShowAsk(storage, 'swipe')).toBe(true);
    await m.rerender(<StudyScreen onOpenLibrary={() => {}} />);
    await waitForId(m, 'swipe-guide');
    expect(mayShowAsk(storage, 'sync')).toBe(false);
  }, 30_000);
});

describe('Study header ⋯ menu', () => {
  it('holds Edit at every width', async () => {
    setPointer(false);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    const m = await mountStudy(storage);
    const more = must(byTestId(m, 'study-more-menu-btn'));
    expect(more.getAttribute('aria-label')).toBe('More actions');

    await click(more);
    await click(must(byTestId(m, 'study-edit')));
    await vi.waitFor(async () => {
      await flush(1);
      expect(m.container.querySelector('dialog')).not.toBeNull();
    });
  }, 30_000);

  it('without the Popover API the menu drops below ⋯ and closes on Escape or a tap outside', async () => {
    setPointer(false);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    const m = await mountStudy(storage);
    const more = must(byTestId(m, 'study-more-menu-btn'));
    const menu = must(byTestId<HTMLElement>(m, 'study-more-menu'));
    expect(menu.hidden).toBe(true);
    // Out of the header's flow, so opening it never pushes the row.
    expect(menu.className).toContain('absolute');

    await click(more);
    expect(menu.hidden).toBe(false);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menu.hidden).toBe(true);
    // Focus leaves ⋯, as with a native popover, so Space reveals the card.
    expect(document.activeElement).not.toBe(more);

    await click(more);
    expect(menu.hidden).toBe(false);
    await act(async () => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(menu.hidden).toBe(true);
  }, 30_000);
});

describe('Study options in the ⋯ menu, without the Popover API', () => {
  it('Done closes the whole menu, and the next opening starts with the options closed', async () => {
    setPointer(false);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    const m = await mountStudy(storage);
    const menu = must(byTestId<HTMLElement>(m, 'study-more-menu'));
    // The plain height cap stays, for browsers without anchor positioning.
    expect(menu.className.split(' ')).toContain('max-h-[calc(100dvh-8rem)]');
    const panel = () => must(byTestId<HTMLElement>(m, 'study-options-panel'));
    await click(must(byTestId(m, 'study-more-menu-btn')));
    await click(must(byTestId(m, 'study-options-btn')));
    expect(panel().hidden).toBe(false);
    await waitForId(m, 'study-options-done');
    await click(must(byTestId(m, 'study-options-done')));
    expect(menu.hidden).toBe(true);
    await click(must(byTestId(m, 'study-more-menu-btn')));
    expect(menu.hidden).toBe(false);
    expect(panel().hidden).toBe(true);

    // Closing with ⋯ itself also folds the options away.
    const more = must(byTestId<HTMLElement>(m, 'study-more-menu-btn'));
    await click(must(byTestId(m, 'study-options-btn')));
    expect(panel().hidden).toBe(false);
    await click(more);
    expect(menu.hidden).toBe(true);
    await click(more);
    expect(panel().hidden).toBe(true);

    // Escape gives focus back to the page, not to ⋯.
    more.focus();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).not.toBe(more);
  }, 30_000);
});

describe('rating buttons', () => {
  it('only Good is in the accent colour', async () => {
    setPointer(false);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    const m = await mountStudy(storage);
    await pressKey(' ');
    const accented = [...must(byTestId(m, 'rating-bar')).querySelectorAll('button')]
      .filter((b) => b.className.includes('bg-[var(--accent)]'))
      .map((b) => b.dataset['testid']);
    expect(accented).toEqual(['rate-good']);
  }, 30_000);
});

describe('counts', () => {
  it('the header shows cards left; the menu spells out new, learning and due', async () => {
    setPointer(false);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    const m = await mountStudy(storage);
    expect(byTestId(m, 'study-left')?.textContent).toBe('1 left');
    expect(byTestId(m, 'study-counts')?.textContent).toBe('1 new · 0 learning · 0 due');
    expect(byTestId(m, 'count-new')?.textContent).toBe('1');
  }, 30_000);
});

describe('"Reveal more" first-use hint', () => {
  async function revealOnce(): Promise<Mounted> {
    setPointer(false);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    const m = await mountStudy(storage, sampleEvents());
    const deck = must([...m.app().state.decks.values()].find((d) => d.language === 'ko'));
    await act(async () => m.app().setActiveDeckId(deck.id));
    await flush();
    await click(must(byTestId(m, 'reveal-button')));
    await flush();
    return m;
  }

  it('shows under the button until it is used, then never again on this device', async () => {
    const m = await revealOnce();
    expect(byTestId(m, 'reveal-more-button')).not.toBeNull();
    expect(byTestId(m, 'reveal-more-hint')?.textContent).toContain(
      'Shows the next part of the card',
    );
    await click(must(byTestId(m, 'reveal-more-button')));
    await flush();
    expect(byTestId(m, 'reveal-more-hint')).toBeNull();
    expect(localStorage.getItem(REVEAL_MORE_HINT_KEY)).toBe('1');

    mounted = await teardownMounted(mounted);
    const again = await revealOnce();
    expect(byTestId(again, 'reveal-more-button')).not.toBeNull();
    expect(byTestId(again, 'reveal-more-hint')).toBeNull();
  }, 30_000);

  it('can be dismissed without using the button', async () => {
    const m = await revealOnce();
    await click(must(byTestId(m, 'reveal-more-hint-dismiss')));
    await flush();
    expect(byTestId(m, 'reveal-more-hint')).toBeNull();
    expect(byTestId(m, 'reveal-more-button')).not.toBeNull();
    expect(localStorage.getItem(REVEAL_MORE_HINT_KEY)).toBe('1');
  }, 30_000);
});

describe('landscape rating column', () => {
  const bar = (props: Partial<Parameters<typeof RatingBar>[0]>) =>
    createElement(RatingBar, {
      isRevealed: false,
      isFullyRevealed: false,
      revealStep: 0,
      totalRevealSteps: 1,
      ratingMode: '3',
      suggestedRating: undefined,
      intervals: null,
      onRevealNext: () => {},
      onRate: () => {},
      ...props,
    });
  const column = (m: Mounted) => must(m.container.querySelector('[tabindex="-1"]'));

  it('takes no width beside the card while it holds nothing visible', async () => {
    mounted = await mountWithApp(bar({ showRevealButton: false }), { initialEvents: [] });
    expect(column(mounted).className).not.toContain('short:w-44');
    await mounted.rerender(bar({ showRevealButton: false, isRevealed: true, revealStep: 1 }));
    expect(column(mounted).className).toContain('short:w-44');
  });

  it('keeps its width when Show Answer is visible', async () => {
    mounted = await mountWithApp(bar({ showRevealButton: true }), { initialEvents: [] });
    expect(column(mounted).className).toContain('short:w-44');
  });
});

describe('Listen prompt on small cards', () => {
  it('is compact on phones and landscape, full size from the sm breakpoint', async () => {
    setPointer(true);
    const storage = createMemoryStorage();
    syncAnswered(storage);
    // Render the Listen answer mode through the screen's own card for the sample Korean deck.
    const m = await mountStudy(storage, sampleEvents());
    const state = m.app().state;
    const card = must([...state.cards.values()].find((c) => !c.empty));
    const note = must(state.notes.get(card.note_id));
    const deck = must(state.decks.get(card.deck_id));
    const layout = must(state.layouts.get(card.layout_id));
    mounted = await teardownMounted(mounted);
    mounted = await mountWithApp(
      listenAnswerMode.render({
        state,
        card,
        note,
        deck,
        layout: { ...layout, answer_mode: 'listen' },
        noteType: undefined,
        fieldMetaByKey: new Map(),
        populatedRevealSteps: [],
        revealStep: 0,
        isRevealed: false,
        isFullyRevealed: false,
        turned: false,
        hideFrontRuby: false,
        pinyinToneColors: false,
        studyDayIndex: 0,
        evaluation: null,
        onRevealNext: () => {},
        onEvaluateAndReveal: () => {},
        onSpeak: () => {},
      }),
      { platform: createTestPlatform(storage) },
    );
    const prompt = must(byTestId(mounted, 'listen-prompt'));
    expect(prompt.className).toContain('sm:pt-6');
    expect(prompt.className).not.toMatch(/(^| )pt-6/);
    const icon = must(prompt.firstElementChild);
    expect(icon.className).toContain('h-14');
    expect(icon.className).toContain('sm:h-20');
    expect(icon.className).toContain('[@media(max-height:640px)]:hidden');
  }, 30_000);
});
