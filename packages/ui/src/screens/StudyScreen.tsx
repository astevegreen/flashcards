import {
  buildStudyQueue,
  compareCodeUnits,
  getStudyDayIndex,
  previewIntervals,
  resolveCardAudioTarget,
  resolveDayStartHour,
  resolveDeckFsrsConfig,
  resolveLayoutSpeakTiming,
  type Card,
  type CollectionState,
  type Deck,
  type Layout,
  type Note,
  type NoteType,
  type ReviewRating,
  type StudyOrder,
  deckNoteType,
} from '@flash/core';
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LazyErrorBoundary, lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { retryImport } from '../lazy/retryImport.ts';
import type * as DeferredSyncPromptModuleType from '../onboarding/DeferredSyncPromptSlot.tsx';
import { useApp, type AppContextValue, type UndoEntry } from '../state/AppContext.tsx';
import { useSyncState } from '../state/syncStateStore.ts';
import { inStudyScope } from '../state/undoGuard.ts';
import { useActiveLanguages } from '../state/useActiveLanguages.ts';
import { eventTimeMs, useNow } from '../state/useNow.ts';
import { getAnswerMode } from '../study/answerModes/registry.ts';
import { dueCountsText, learningCountText } from '../study/dueCounts.ts';
import { msUntilNextLocalHour, studyDayKey } from '../study/queueClock.ts';
import { isTurnedSide, populatedRevealStepsFor, readFlipStyle } from '../study/revealSteps.ts';
import { showRubyToggle } from '../study/rubyToggle.ts';
import type { AnswerEvaluation, FieldMeta } from '../study/answerModes/types.ts';
import {
  isStudyFilterInScope,
  resolveStudyQueueDeckId,
  setStudyFilter,
  useStudyFilter,
  type ActiveStudyFilter,
  type StudySession,
} from '../study/filterStore.ts';
import { RatingBar } from '../study/RatingBar.tsx';
import { EMPTY_SESSION_TALLY, tallyRating, tallyRedo, tallyUndo } from '../study/sessionTally.ts';
import { StudyCard } from '../study/StudyCard.tsx';
import {
  canVerticalSwipeFromScroll,
  classifySwipe,
  nextRevealStep,
  readSwipeMapping,
  resolveStudyKeyAction,
  revealHint,
  SWIPE_RATING,
  type StudyKeyAction,
} from '../study/studyGestures.ts';
import { StudyOptionsBar } from '../study/StudyOptionsBar.tsx';
import { StudyMoreMenu } from '../study/StudyMoreMenu.tsx';
import { useSessionStudyOrder } from '../study/studyOptionsStore.ts';
import { primaryPointerIsCoarse, readShowAnswerButton } from '../study/showAnswerButton.ts';
import { hasRatingSwipe, readHideRatingButtons } from '../study/hideRatingButtons.ts';
import { readRevealMoreHintDone, storeRevealMoreHintDone } from '../study/revealMoreHint.ts';
import { shouldShowSwipeGuide, storeSwipeGuideDismissed } from '../study/swipeGuide.ts';
import { putAskFirst, useAskWanted, useMarkAskShown, useMayShowAsk } from '../state/sessionAsks.ts';
import { commitFirstStudySession, peekFirstStudySession } from '../study/firstStudySession.ts';

const LazySwipeGuideBanner = lazyWithRetry(() =>
  import('../study/SwipeGuideBanner.tsx').then((m) => ({ default: m.SwipeGuideBanner })),
);
const LazyRatingSwipeHint = lazyWithRetry(() =>
  import('../study/SwipeGuideBanner.tsx').then((m) => ({ default: m.RatingSwipeHint })),
);

// The live region for the study flow (§10). Lazy, so it costs the initial bundle nothing; it only
// has to be there before the first reveal. The due-count sentence is rendered eagerly below.
const LazyStudyAnnouncer = lazyWithRetry(() =>
  import('../study/StudyAnnouncer.tsx').then((m) => ({ default: m.StudyAnnouncer })),
);

const LazyNoteEditDialog = lazyWithRetry(
  () => import('../components/NoteEditDialog.tsx').then((m) => ({ default: m.NoteEditDialog })),
  { closeWith: 'onClose' },
);
// The "All caught up" panel shows only between sessions, so it stays off the critical path (§8);
// its chunk is fetched after mount (below), so it is ready when the session ends.
const importCaughtUpPanel = () => import('../study/CaughtUpPanel.tsx');
const LazyCaughtUpPanel = lazyWithRetry(() =>
  importCaughtUpPanel().then((m) => ({ default: m.CaughtUpPanel })),
);
// The Phase 9 Filter panel is off the critical path (§8).
const LazyStudyFilterPanel = lazyWithRetry(
  () => import('../study/StudyFilterPanel.tsx').then((m) => ({ default: m.StudyFilterPanel })),
  { closeWith: 'onClose' },
);

// Zero-deck screen with first-run onboarding (pick a language, then a starter deck): shown only
// while the collection is empty, so it stays off the critical path (§8).
const LazyEmptyCollection = lazyWithRetry(() =>
  import('../study/EmptyCollection.tsx').then((m) => ({ default: m.EmptyCollection })),
);

// Deferred onboarding sync prompt (§8: not in the initial study chunk). The module is imported and
// the per-device onboarding record read when the study screen mounts, so the prompt can paint in
// the same commit as the caught-up panel instead of shifting it later. Kept once loaded, so a
// remount (back from Settings) has it synchronously.
type DeferredSyncPromptModule = typeof DeferredSyncPromptModuleType;
let loadedDeferredSyncPrompt: DeferredSyncPromptModule | undefined;
/** An add-device link sends a device with cards to Settings once (per link, so a second link opened inside a native shell routes too). */
let addDeviceLinkRouted: unknown;

function useDeferredSyncPromptModule(
  storage: Parameters<DeferredSyncPromptModule['preloadDeferredSyncPrompt']>[0],
): { mod: DeferredSyncPromptModule | undefined; readyAtMount: boolean; failed: boolean } {
  const [readyAtMount] = useState(() => loadedDeferredSyncPrompt !== undefined);
  const [mod, setMod] = useState(loadedDeferredSyncPrompt);
  // A failed load is remembered per storage, like the record read: a new storage tries again.
  const [failedFor, setFailedFor] = useState<object>();
  const failed = failedFor === storage;
  // Renders again once this storage's onboarding record is read, so the session's asks see it
  // (the module may already be loaded, from an earlier mount, when the storage is new).
  const [, setRecordReadFor] = useState<object>();
  useEffect(() => {
    importCaughtUpPanel().catch(() => {}); // Warm the caught-up chunk; its own load retries.
    let live = true;
    (mod
      ? Promise.resolve(mod)
      : retryImport(() => import('../onboarding/DeferredSyncPromptSlot.tsx'))
    )
      .then(async (m) => {
        await m.preloadDeferredSyncPrompt(storage);
        loadedDeferredSyncPrompt = m;
        if (!live) return;
        setMod(m);
        setRecordReadFor(storage);
      })
      .catch(() => {
        // Optional prompt: a failed chunk load just means it is not offered this time, and the
        // session's one ask goes to the next in line.
        if (live) setFailedFor(storage);
      });
    return () => {
      live = false;
    };
  }, [mod, storage]);
  return { mod, readyAtMount, failed };
}

export interface StudyScreenProps {
  onOpenLibrary: () => void;
  onOpenSettings?: () => void;
}

interface SwipeState {
  dx: number;
  dy: number;
  active: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (target.closest('dialog[open]')) return true;
  return false;
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('button, a, input, textarea, select, label'));
}

const NO_SWIPE: SwipeState = { dx: 0, dy: 0, active: false };

/** The note, deck, layout and note type of the card being studied. */
interface StudyCardContext {
  note?: Note | undefined;
  deck?: Deck | undefined;
  layout?: Layout | undefined;
  noteType?: NoteType | undefined;
}

function resolveCardContext(state: CollectionState, card: Card | undefined): StudyCardContext {
  if (!card) return {};
  const deck = state.decks.get(card.deck_id);
  return {
    note: state.notes.get(card.note_id),
    deck,
    layout: state.layouts.get(card.layout_id),
    noteType: deckNoteType(state, deck),
  };
}

/** Today's queue: a custom-study session's own queue, else the (optionally filtered) schedule. */
function buildScreenQueue(
  state: CollectionState,
  studyFilter: ActiveStudyFilter | undefined,
  deckId: string | undefined,
  nowMs: number,
  tzOffsetMinutes: number,
  order: StudyOrder | undefined,
) {
  if (studyFilter?.session) {
    return studyFilter.session.buildQueue(state, { deckId, nowMs, tzOffsetMinutes });
  }
  return buildStudyQueue(state, {
    ...(deckId === undefined ? {} : { deckId }),
    ...(studyFilter === undefined ? {} : { filter: studyFilter.filter }),
    ...(order === undefined ? {} : { order }),
    nowMs,
    tzOffsetMinutes,
  });
}

/**
 * Undo is enabled only when there is something to undo: the session's last answer, else a review
 * of the deck being studied (C8).
 */
function canUndo(session: StudySession | undefined, reviewUndoable: boolean): boolean {
  if (session?.undo) return session.canUndo?.() ?? true;
  return reviewUndoable;
}

function lastInScope(stack: readonly UndoEntry[], activeDeckId: string | undefined): boolean {
  const last = stack.at(-1);
  return last !== undefined && inStudyScope(last, activeDeckId);
}

function layoutLabelFor(layout: Layout, card: Card): string {
  return card.variant > 0 ? `${layout.name} · c${card.variant}` : layout.name;
}

/**
 * Onboarding's starter deck: seeds only that sample deck (lazily) and studies it right away.
 * Rejects when the samples chunk cannot load (stale deploy, offline cache miss), so the caller
 * can keep onboarding open and let the user retry.
 */
// Onboarding decks live behind one seam (`onboarding/starterDecks.ts`), loaded only on demand.
async function startOnboardingDeck(
  slug: string,
  app: Pick<AppContextValue, 'getEventFactory' | 'setActiveDeckId' | 'emitEvents' | 'platform'>,
): Promise<void> {
  const decks = await retryImport(() => import('../onboarding/starterDecks.ts'));
  await decks.startOnboardingDeck(slug, app);
}

export function StudyScreen({ onOpenLibrary, onOpenSettings }: Readonly<StudyScreenProps>) {
  const {
    platform,
    state,
    stateVersion,
    activeDeckId,
    setActiveDeckId,
    undoStack,
    redoStack,
    audio,
    rateCard,
    undoLastReview,
    redoLastUndo,
    updateNote,
    markNoteReviewed,
    emitEvents,
    getEventFactory,
    addDeviceLink,
  } = useApp();
  const syncProvider = useSyncState((s) => s.provider);
  const rubyLanguage = useActiveLanguages().hasFeature('ruby');

  const [revealStep, setRevealStep] = useState(0);
  // The answer was shown once for this showing. Flipping back to the front (`revealStep` 0) keeps
  // the rating buttons, so the learner can flip freely and rate when ready.
  const [answerSeen, setAnswerSeen] = useState(false);
  const [showAnswerButton] = useState(readShowAnswerButton);
  const [swipeMapping] = useState(readSwipeMapping);
  // Settings › Hide rating buttons, unless no swipe rates: then the buttons are the only way.
  const [hideRatingButtons] = useState(
    () => readHideRatingButtons() && hasRatingSwipe(swipeMapping),
  );
  const [flipStyle] = useState(readFlipStyle);
  const deferredSyncPrompt = useDeferredSyncPromptModule(platform.storage);
  const [furiganaOverride, setFuriganaOverride] = useState<boolean | null>(null);
  const [evaluation, setEvaluation] = useState<AnswerEvaluation | null>(null);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [swipe, setSwipe] = useState<SwipeState>(NO_SWIPE);
  const [bounceBack, setBounceBack] = useState(false);
  const [showSwipeGuide, setShowSwipeGuide] = useState(() => shouldShowSwipeGuide());
  // Touch devices get words on the due-count chips: the hover tooltip never shows there.
  const [countWords] = useState(primaryPointerIsCoarse);
  const [revealMoreHintDone, setRevealMoreHintDone] = useState(readRevealMoreHintDone);
  // The sync prompt is on screen: "All caught up" waits until it is answered.
  const [syncPromptShown, setSyncPromptShown] = useState(false);
  // When a timer or a handler last asked for a fresh queue (wake, study-day rollover, rate, undo,
  // redo). Read from the clock outside render; see `queueNowMs` below.
  const [queueStampMs, setQueueStampMs] = useState(0);
  const stampQueue = useCallback(() => setQueueStampMs(eventTimeMs()), []);
  // 'more' = opened by "Study more": the custom study choices without the filters.
  const [showFilterPanel, setShowFilterPanel] = useState<boolean | 'more'>(false);
  const storedStudyFilter = useStudyFilter();
  // A filter only applies to the deck selection it was started under and while its decks exist;
  // switching deck elsewhere (Library "Study", archive) or resetting the collection drops it.
  const studyFilter =
    storedStudyFilter && isStudyFilterInScope(storedStudyFilter, activeDeckId, state.decks)
      ? storedStudyFilter
      : undefined;
  // The open filter panel owns the screen: the card it would squish below it is not mounted, so
  // a drag never lands on the card's swipe area (touch-action: none) and the panel can scroll.
  const filterPanelOpen = showFilterPanel !== false && !studyFilter;
  useEffect(() => {
    if (storedStudyFilter && !studyFilter) setStudyFilter(undefined);
  }, [storedStudyFilter, studyFilter]);

  const cardScrollRef = useRef<HTMLDivElement | null>(null);
  const pointerStartRef = useRef<{
    id: number;
    x: number;
    y: number;
    startedInScrollableBody: boolean;
    startScrollTop: number;
    scrolled: boolean;
    /** The showing the gesture began on: a different one by pointer-up drops it. */
    showingKey: string;
    /** Last commit-threshold intent that fired a detent haptic during this drag. */
    detentIntent: string | null;
  } | null>(null);
  // Set when each showing commits (the layout effect below), before any rating can read it.
  const cardShownAtRef = useRef(0);
  // Prevents rapid double-taps on a rating button from double-rating the same showing before React commits.
  const lastRatedShowingRef = useRef<string | null>(null);
  // Session summary metrics for the lazy CaughtUpPanel; Undo and Redo keep them exact.
  const [sessionTally, setSessionTally] = useState(EMPTY_SESSION_TALLY);
  const sessionAnswers = sessionTally.answers;
  // Counts card showings, so a card that comes straight back (rated Again with nothing else due,
  // or undone) is shown afresh: reveal, typed input and Listen auto-play reset as for a new card (C10).
  const [showing, setShowing] = useState(0);
  // The showing whose hidden rating buttons "Show ratings" brought back.
  const [ratingsShownFor, setRatingsShownFor] = useState(-1);
  // The rating that brought up the current showing, for the screen reader ("Rated Good.").
  const [ratedAs, setRatedAs] = useState<{ rating: ReviewRating; showing: number } | null>(null);

  const decks = useMemo(
    () =>
      [...state.decks.values()]
        .filter((d) => !d.archived)
        .sort((a, b) => compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion],
  );

  // Opened from another device's add-device link on a device that already has cards: "Sync my
  // devices" (with that provider preselected) is in Settings here, so go there, once per page
  // load. An empty collection shows it in place instead.
  const hasDecks = decks.length > 0;
  useEffect(() => {
    if (addDeviceLinkRouted === addDeviceLink || !addDeviceLink || !hasDecks || !onOpenSettings) {
      return;
    }
    addDeviceLinkRouted = addDeviceLink;
    onOpenSettings();
  }, [addDeviceLink, hasDecks, onOpenSettings]);

  // The minute-ticking clock for what only displays time (the study day, "due in 3 min"); it reads
  // the clock again on every collection change.
  const clock = useNow({ refreshOn: stateVersion });
  const { nowMs, tzOffsetMinutes } = clock;
  // The queue's own `now`: the later of the ticking clock and the last stamp. The queue is rebuilt
  // only when its inputs change (a rating, a sync, a filter) or a stamp lands, never on a bare tick,
  // so a card that falls due while another is on screen waits for the next rating instead of
  // replacing the card being answered. Rate, undo, redo and the timers stamp, so those rebuilds see
  // the real time; any other rebuild (a sync merge, a filter) sees a time at most one tick old.
  const queueNowMs = Math.max(queueStampMs, nowMs);

  // A filter naming its own decks (e.g. a Study Set saved under another deck) runs on those decks.
  const queueDeckId = resolveStudyQueueDeckId(studyFilter, activeDeckId);
  // Study options chip: this session's card order (`undefined` = Settings defaults).
  const sessionOrder = useSessionStudyOrder(activeDeckId);
  const { queueResult, queueBuiltAtMs } = useMemo(
    () => ({
      queueResult: buildScreenQueue(
        state,
        studyFilter,
        queueDeckId,
        queueNowMs,
        tzOffsetMinutes,
        sessionOrder,
      ),
      queueBuiltAtMs: queueNowMs,
    }),
    // `queueNowMs` is left out on purpose: a tick alone must not rebuild the queue (see above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, queueDeckId, studyFilter, sessionOrder, queueStampMs],
  );

  // Auto-wake queue when an intraday learning/relearning card becomes due
  const nextLearningDueAt = queueResult.nextLearningDueAt;
  useEffect(() => {
    if (queueResult.queue.length > 0 || nextLearningDueAt === undefined) return;
    const delayMs = Math.max(250, Math.min(nextLearningDueAt - eventTimeMs() + 100, 60_000));
    const timer = window.setTimeout(stampQueue, delayMs);
    return () => window.clearTimeout(timer);
  }, [queueResult.queue.length, nextLearningDueAt, queueStampMs, stampQueue]);

  // A queue left open across a study-day rollover never refreshed (C5). Check at each local hour
  // and when the app comes back to the foreground; rebuild only when some deck's study day has
  // changed, so a revealed card isn't swapped out for nothing. Compared with the time the queue was
  // built for, which can be up to a tick old (or older while the page was hidden), not the clock now.
  useEffect(() => {
    const builtFor = studyDayKey(state, queueBuiltAtMs);
    let timer = 0;
    const check = () => {
      if (studyDayKey(state, eventTimeMs()) !== builtFor) stampQueue();
      else arm();
    };
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(check, msUntilNextLocalHour(eventTimeMs()));
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    // Check at once: a queue rebuilt (by a sync, say) from a time before the rollover is stale now.
    check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [state, stateVersion, queueBuiltAtMs, stampQueue]);

  const { counts } = queueResult;
  const learningLater = counts.learningLater ?? 0;
  const currentCard = queueResult.queue[0];
  const {
    note: currentNote,
    deck: currentDeck,
    layout: currentLayout,
    noteType: currentNoteType,
  } = resolveCardContext(state, currentCard);

  const currentAudioTarget = useMemo(() => {
    if (!currentNote || !currentLayout || !currentDeck) return undefined;
    return resolveCardAudioTarget(currentNote, currentLayout, currentNoteType, currentDeck);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDeck, currentLayout, currentNote, currentNoteType, stateVersion]);
  // The front leaves out the cloze deletions it hides; other layouts speak the same on both sides.
  const currentVariant = currentCard?.variant;
  const frontAudioTarget = useMemo(() => {
    if (!currentNote || !currentLayout || !currentDeck) return undefined;
    return resolveCardAudioTarget(currentNote, currentLayout, currentNoteType, currentDeck, {
      side: 'front',
      ...(currentVariant !== undefined ? { variant: currentVariant } : {}),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDeck, currentLayout, currentNote, currentNoteType, currentVariant, stateVersion]);
  /** The front speaks less than the back (a cloze blank): the back speaks again on reveal. */
  const frontSpeechDiffers =
    frontAudioTarget !== undefined &&
    currentAudioTarget !== undefined &&
    (frontAudioTarget.normalizedText !== currentAudioTarget.normalizedText ||
      frontAudioTarget.attachedMediaHash !== currentAudioTarget.attachedMediaHash);

  const currentSpeakTiming = currentLayout ? resolveLayoutSpeakTiming(currentLayout) : 'manual';

  const {
    preloadCards: preloadAudioCards,
    stop: stopAudio,
    unlock: unlockAudio,
    speakTarget: speakAudioTarget,
    ttsConfig,
  } = audio;

  // 2–3 card RAM lookahead preloader (§7.2): warms current + next 3 cards into ObjectURLs
  const lookaheadSignature = queueResult.queue
    .slice(0, 4)
    .map((c) => c.id)
    .join(',');
  useEffect(() => {
    preloadAudioCards(queueResult.queue.slice(0, 4));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preloadAudioCards, lookaheadSignature, stateVersion, ttsConfig]);

  // Background lookahead stroke pre-caching for upcoming `draw` cards (strictly lazy; 0 KB on Flip decks)
  useEffect(() => {
    if (!platform.getStrokeDataProvider) return;
    const upcomingDrawCards = queueResult.queue.slice(0, 3).filter((c) => {
      const lay = state.layouts.get(c.layout_id);
      return lay?.answer_mode === 'draw';
    });
    if (upcomingDrawCards.length === 0) return;

    let cancelled = false;
    void Promise.all([import('../study/strokePrecache.ts'), platform.getStrokeDataProvider()])
      .then(([precache, strokeProvider]) =>
        precache.precacheUpcomingDrawCards(
          state,
          upcomingDrawCards,
          strokeProvider,
          () => cancelled,
        ),
      )
      .catch(() => {
        // Non-blocking background lookahead
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookaheadSignature, platform, stateVersion]);

  // Stop any playing audio on unmount (depend only on stable `stopAudio`, never the `audio` state wrapper)
  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, [stopAudio]);

  const activeModePlugin = useMemo(
    () => getAnswerMode(currentLayout?.answer_mode ?? 'flip'),
    [currentLayout?.answer_mode],
  );

  // Cheap enough to recompute each render; `nowMs` moves at each tick.
  const studyDayIndex = getStudyDayIndex(
    nowMs,
    tzOffsetMinutes,
    resolveDayStartHour(currentDeck?.settings.day_start_hour, state.preferences.day_start_hour),
  );

  const fieldMetaByKey = useMemo(() => {
    const map = new Map<string, FieldMeta>();
    if (currentNoteType) {
      for (const f of currentNoteType.fields) {
        map.set(f.key, { label: f.label, lang: f.lang, kind: f.kind });
      }
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentNoteType, stateVersion]);

  // Only include reveal steps that contain at least one non-empty field on the current note
  const populatedRevealSteps = useMemo(
    () => populatedRevealStepsFor(currentLayout, currentNote),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentLayout, currentNote, stateVersion],
  );

  const totalRevealSteps = populatedRevealSteps.length;
  const isRevealed = revealStep > 0;
  const isFullyRevealed = revealStep >= totalRevealSteps;
  /** Rating is open: the answer is on screen now, or was before the learner flipped back. */
  const canRate = isRevealed || answerSeen;
  // The speaker shows only when the side on screen has something to speak: a cloze front whose
  // whole speakable text sits inside the deletion has nothing, though its back does.
  const shownAudioTarget = isRevealed ? currentAudioTarget : frontAudioTarget;
  const showSpeaker = Boolean(
    shownAudioTarget?.attachedMediaHash || shownAudioTarget?.normalizedText,
  );

  // Reset local card reveal state whenever the active card changes or is shown again (a rating, an
  // undo or a redo bumps `showing`), in the render that sees it, so a card that changes without a
  // rating (a sync merge, a clock tick) is never committed with the previous card's reveal step:
  // its answer used to flash for a frame (C4). `showing` holds no colon, so the key is unambiguous.
  const showingKey = `${currentCard?.id}:${showing}`;
  const [shownKey, setShownKey] = useState(showingKey);
  if (shownKey !== showingKey) {
    setShownKey(showingKey);
    setRevealStep(0);
    setAnswerSeen(false);
    setFuriganaOverride(null);
    setEvaluation(null);
    setSwipe(NO_SWIPE);
  }

  // Time the new showing and trigger front auto-play, before the card is painted.
  useLayoutEffect(() => {
    cardShownAtRef.current = Date.now();

    const autoPlayFront =
      currentLayout?.answer_mode === 'listen' ||
      (Boolean(state.preferences.auto_play_audio) && currentSpeakTiming === 'front');
    if (autoPlayFront && currentCard && frontAudioTarget) {
      void audio.speakTarget(frontAudioTarget, 1.0);
    }
    // Only re-run when the active card changes or is shown again (not on unrelated state ticks)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showingKey]);

  // Ruby (furigana, pinyin) is offered for ja/zh. Korean shows Hanja as plain text, so a Korean
  // card gets the toggle only when ruby already stored in it is hidden on the front.
  const showFuriganaToggle = showRubyToggle(rubyLanguage, currentLayout, currentNote);
  const hideFrontRuby =
    furiganaOverride ?? (!isRevealed && Boolean(currentLayout?.hide_furigana_on_front));

  // Practice answers never reach the schedule, so the buttons promise no next time there.
  const practising = studyFilter?.session?.kind === 'practice';
  const intervals = useMemo(() => {
    if (!currentCard || !canRate || practising) return null;
    const cfg = resolveDeckFsrsConfig(state, currentCard.deck_id, queueNowMs);
    return previewIntervals(currentCard.schedule, queueNowMs, cfg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCard, canRate, practising, state, stateVersion]);

  const ratingMode = state.preferences.rating_button_mode;

  // Speaks on the first 0 -> 1 flip (not on later flips round) when the layout speaks on reveal,
  // or when the front spoke a cloze blank and the back now speaks the whole sentence.
  // Runs synchronously inside the gesture so iOS Safari allows playback (§7.2).
  const speakOnFirstReveal = useCallback(() => {
    unlockAudio();
    const speakNow =
      revealStep === 0 &&
      !answerSeen &&
      state.preferences.auto_play_audio &&
      (currentSpeakTiming === 'reveal' || (currentSpeakTiming === 'front' && frontSpeechDiffers));
    if (speakNow && currentCard && currentAudioTarget) {
      void speakAudioTarget(currentAudioTarget, 1.0);
    }
  }, [
    answerSeen,
    currentAudioTarget,
    currentCard,
    currentSpeakTiming,
    frontSpeechDiffers,
    revealStep,
    speakAudioTarget,
    state.preferences.auto_play_audio,
    unlockAudio,
  ]);

  const capturesFront = activeModePlugin.capturesFrontInteraction;
  // "Turn the card" (Settings): each step on its own side. Typed, choice, draw and typed cloze keep
  // adding below, because their front holds the learner's own answer and its feedback. A cloze
  // switched to typing on the card counts once it is answered (`evaluation`).
  const answersOnFront =
    capturesFront ||
    evaluation !== null ||
    (currentLayout?.answer_mode === 'cloze' && Boolean(currentLayout.cloze_typed));
  const turnCard = flipStyle === 'turn' && !answersOnFront;
  const turned = isTurnedSide(turnCard, revealStep, totalRevealSteps);
  const dismissRevealMoreHint = useCallback(() => {
    storeRevealMoreHintDone();
    setRevealMoreHintDone(true);
  }, []);
  // "Reveal more" is on screen: using it (button, tap or Space) retires its first-use hint.
  const revealMoreShown = revealStep > 0 && !isFullyRevealed;
  const handleRevealNext = useCallback(() => {
    if (!currentCard) return;
    platform.haptics?.trigger('flip');
    speakOnFirstReveal();
    if (revealMoreShown && !revealMoreHintDone) dismissRevealMoreHint();
    if (totalRevealSteps > 0) setAnswerSeen(true);
    setRevealStep((prev) => nextRevealStep(prev, totalRevealSteps, capturesFront));
  }, [
    capturesFront,
    currentCard,
    dismissRevealMoreHint,
    platform.haptics,
    revealMoreHintDone,
    revealMoreShown,
    speakOnFirstReveal,
    totalRevealSteps,
  ]);

  const handleEvaluateAndReveal = useCallback(
    (evalResult: AnswerEvaluation) => {
      platform.haptics?.trigger(evalResult.correct ? 'correct' : 'wrong');
      speakOnFirstReveal();
      setEvaluation(evalResult);
      if (totalRevealSteps > 0) setAnswerSeen(true);
      setRevealStep((prev) => Math.max(1, Math.min(totalRevealSteps, prev + 1)));
    },
    [platform.haptics, speakOnFirstReveal, totalRevealSteps],
  );

  // The speaker button speaks the side on screen: a cloze front never speaks its answer.
  const handleSpeak = useCallback(
    (rate = 1.0) => {
      if (!currentCard || !shownAudioTarget) return;
      unlockAudio();
      void speakAudioTarget(shownAudioTarget, rate);
    },
    [currentCard, shownAudioTarget, speakAudioTarget, unlockAudio],
  );

  const handleRate = useCallback(
    (rating: ReviewRating, options?: { allowUnrevealed?: boolean }) => {
      if (!currentCard) return;
      if (!canRate && !options?.allowUnrevealed) return;
      if (lastRatedShowingRef.current === showingKey) return;
      lastRatedShowingRef.current = showingKey;
      platform.haptics?.trigger('rate');
      unlockAudio();
      stopAudio();
      const elapsed = Math.max(0, Date.now() - cardShownAtRef.current);
      const typedAnswer = evaluation?.typedAnswer;
      const sessionRate = studyFilter?.session?.rate;
      const answer = {
        cardId: currentCard.id,
        rating,
        elapsedMs: elapsed,
        practice: sessionRate !== undefined,
      };
      setSessionTally((prev) => tallyRating(prev, answer));
      // The next showing resets the reveal state as it renders and is timed as it commits.
      setShowing((n) => n + 1);
      setRatedAs({ rating, showing: showing + 1 });
      stampQueue();
      // Custom study practice records its own answers (never FSRS); everything else is a review.
      if (sessionRate) sessionRate(currentCard, rating, elapsed);
      else
        rateCard(
          currentCard,
          rating,
          elapsed,
          typedAnswer === undefined ? undefined : { typedAnswer },
        );
    },
    [
      canRate,
      currentCard,
      evaluation?.typedAnswer,
      platform.haptics,
      rateCard,
      showing,
      showingKey,
      stopAudio,
      stampQueue,
      studyFilter,
      unlockAudio,
    ],
  );

  const undoAvailable = canUndo(studyFilter?.session, lastInScope(undoStack, activeDeckId));
  const triggerBounceBack = useCallback(() => {
    setBounceBack(false);
    window.requestAnimationFrame(() => setBounceBack(true));
  }, []);

  const handleUndo = useCallback(() => {
    stopAudio();
    const undoPractice = studyFilter?.session?.undo;
    const undoneCardId = undoPractice ? undefined : undoStack.at(-1)?.cardId;
    if ((undoPractice ?? undoLastReview)()) {
      setSessionTally((prev) => tallyUndo(prev, undoneCardId));
      setShowing((n) => n + 1);
      stampQueue();
      return true;
    }
    return false;
  }, [stampQueue, stopAudio, studyFilter, undoLastReview, undoStack]);

  // Redo is for FSRS reviews only; a practice session keeps its own one-way Undo.
  const canRedo = !studyFilter?.session?.undo && lastInScope(redoStack, activeDeckId);
  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    stopAudio();
    const redoneCardId = redoStack.at(-1)?.cardId;
    if (redoLastUndo()) {
      setSessionTally((prev) => tallyRedo(prev, redoneCardId));
      setShowing((n) => n + 1);
      stampQueue();
    }
  }, [canRedo, redoLastUndo, redoStack, stampQueue, stopAudio]);

  // A layout that shows only readings or only bases has no ruby to hide, so F does nothing there.
  const rubyFlagged =
    currentLayout?.ruby_display === 'readings' || currentLayout?.ruby_display === 'bases';
  const handleToggleFurigana = useCallback(() => {
    if (rubyFlagged || !showFuriganaToggle) return;
    setFuriganaOverride((prev) => !(prev ?? hideFrontRuby));
  }, [hideFrontRuby, rubyFlagged, showFuriganaToggle]);

  // Desktop keyboard shortcuts (§5.1 & §5.2)
  useEffect(() => {
    const runKeyAction = (action: StudyKeyAction) => {
      if (typeof action === 'object') {
        handleRate(action.rating, { allowUnrevealed: action.allowUnrevealed });
      } else if (action === 'undo') {
        if (!handleUndo()) triggerBounceBack();
      } else if (action === 'redo') handleRedo();
      else if (action === 'reveal') handleRevealNext();
      else if (action === 'furigana') handleToggleFurigana();
      else if (action === 'edit') setEditingNote(currentNote ?? null);
      else handleSpeak(action === 'slow' ? 0.75 : 1.0);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (editingNote !== null || filterPanelOpen || isEditableTarget(e.target)) return;
      unlockAudio();
      const action = resolveStudyKeyAction(
        e,
        canRate,
        activeModePlugin.capturesFrontInteraction,
        ratingMode,
      );
      if (action === undefined || (action === 'edit' && !currentNote)) return;
      e.preventDefault();
      runKeyAction(action);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeModePlugin.capturesFrontInteraction,
    currentNote,
    editingNote,
    filterPanelOpen,
    handleRate,
    handleRevealNext,
    handleSpeak,
    handleRedo,
    handleToggleFurigana,
    handleUndo,
    canRate,
    ratingMode,
    triggerBounceBack,
    unlockAudio,
  ]);

  const canSwipeCard = isRevealed || !activeModePlugin.capturesFrontInteraction;
  const isExtrasOpen = isRevealed && totalRevealSteps > 1 && isFullyRevealed;

  // Mobile Pointer Events swipe gestures, as chosen in Settings › Swipe actions. Default:
  // LEFT = Good (3), DOWN = Again (1), UP = Easy (4, or Good in 2-button mode), RIGHT = Back (Undo).
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    audio.unlock();
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (isInteractiveControl(e.target)) return;
    if (!canSwipeCard) return;
    const scrollEl = cardScrollRef.current;
    const startedInScrollableBody = Boolean(
      scrollEl &&
      e.target instanceof Node &&
      scrollEl.contains(e.target) &&
      scrollEl.scrollHeight > scrollEl.clientHeight + 1,
    );
    if (e.pointerType !== 'mouse' && !startedInScrollableBody) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable (e.g. synthetic events)
      }
    }
    pointerStartRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startedInScrollableBody,
      startScrollTop: scrollEl?.scrollTop ?? 0,
      scrolled: false,
      showingKey,
      detentIntent: null,
    };
    setSwipe({ ...NO_SWIPE, active: true });
  };

  const dropSwipe = () => {
    pointerStartRef.current = null;
    setSwipe(NO_SWIPE);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!start || start.id !== e.pointerId) return;
    if (start.showingKey !== showingKey) return dropSwipe();
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const scrollEl = cardScrollRef.current;
    if (start.startedInScrollableBody && scrollEl) {
      if (Math.abs(scrollEl.scrollTop - start.startScrollTop) > 2) {
        start.scrolled = true;
        setSwipe(NO_SWIPE);
        return;
      }
      if (
        Math.abs(dy) > Math.abs(dx) &&
        !canVerticalSwipeFromScroll(
          dy,
          start.startScrollTop,
          scrollEl.scrollHeight,
          scrollEl.clientHeight,
        )
      ) {
        setSwipe(NO_SWIPE);
        return;
      }
    }
    const commitIntent = classifySwipe(dx, dy, ratingMode, 72, 80, swipeMapping);
    const validCommit = commitIntent === 'back' && !undoAvailable ? null : commitIntent;
    if (validCommit !== start.detentIntent) {
      start.detentIntent = validCommit;
      if (validCommit !== null) platform.haptics?.trigger('swipe_detent');
    }
    setSwipe({ dx, dy, active: true });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!start || start.id !== e.pointerId) return;
    pointerStartRef.current = null;
    setSwipe(NO_SWIPE);
    // A card swapped in under the finger (a sync merge, a clock tick, an undo) is not rated.
    if (start.showingKey !== showingKey) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;

    const scrollEl = cardScrollRef.current;
    const didScroll =
      start.scrolled ||
      (start.startedInScrollableBody &&
        scrollEl !== null &&
        Math.abs(scrollEl.scrollTop - start.startScrollTop) > 2);
    if (didScroll) return;

    const verticalAllowed =
      !start.startedInScrollableBody ||
      !scrollEl ||
      Math.abs(dx) >= Math.abs(dy) ||
      canVerticalSwipeFromScroll(
        dy,
        start.startScrollTop,
        scrollEl.scrollHeight,
        scrollEl.clientHeight,
      );

    const intent =
      canSwipeCard && verticalAllowed
        ? classifySwipe(dx, dy, ratingMode, 72, 80, swipeMapping)
        : null;
    if (intent === 'back') {
      if (!handleUndo()) triggerBounceBack();
      return;
    }
    if (intent) {
      handleRate(SWIPE_RATING[intent], { allowUnrevealed: true });
      return;
    }
    // Small tap cycles reveal steps (suppressed on front of interactive modes)
    const isTap = Math.abs(dx) < 12 && Math.abs(dy) < 12;
    if (isTap && canSwipeCard && totalRevealSteps > 0) {
      handleRevealNext();
    }
  };

  const handlePointerCancel = () => {
    pointerStartRef.current = null;
    setSwipe(NO_SWIPE);
  };

  const swipeIntent =
    swipe.active && canSwipeCard
      ? classifySwipe(swipe.dx, swipe.dy, ratingMode, 48, 56, swipeMapping)
      : null;
  const swipeReady =
    swipe.active &&
    canSwipeCard &&
    classifySwipe(swipe.dx, swipe.dy, ratingMode, 72, 80, swipeMapping) !== null;
  const swipeProgress =
    swipe.active && canSwipeCard
      ? Math.min(1, Math.max(Math.abs(swipe.dx) / 72, Math.abs(swipe.dy) / 80))
      : 0;

  // A finished practice round ends as the learner leaves Study (Done leaves too), so cards added
  // afterwards are studied for real instead of joining it. Until then its last answer can be undone.
  // Whoever chose Practice in Settings keeps it.
  const practiceFinished =
    practising &&
    queueResult.queue.length === 0 &&
    (state.preferences.study_method ?? 'schedule') !== 'practice';
  const practiceFinishedRef = useRef(false);
  useLayoutEffect(() => {
    practiceFinishedRef.current = practiceFinished;
  }, [practiceFinished]);
  useEffect(
    () => () => {
      if (practiceFinishedRef.current) setStudyFilter(undefined);
    },
    [],
  );

  const suggestedRating = evaluation?.suggestedRating;
  const needsAiReview = currentNote?.provenance.source === 'ai' && !currentNote.provenance.reviewed;
  const editingDeck = state.decks.get(editingNote?.deck_id ?? '');

  const caughtUp = !currentCard || !currentNote || !currentLayout || !currentDeck;

  const sessionSummary = useMemo(() => {
    let remembered = 0;
    let totalDurationMs = 0;
    for (const answer of sessionAnswers) {
      if (answer.remembered) remembered += 1;
      totalDurationMs += answer.durationMs;
    }
    return { reviewed: sessionAnswers.length, remembered, totalDurationMs };
  }, [sessionAnswers]);

  // Only the answer that finishes the queue is a success: not opening a deck with nothing due, nor
  // a pause until a learning card comes back.
  const sessionDone = caughtUp && nextLearningDueAt === undefined;
  const answeredRef = useRef(0);
  useEffect(() => {
    const answered = sessionAnswers.length > answeredRef.current;
    answeredRef.current = sessionAnswers.length;
    if (answered && sessionDone) platform.haptics?.trigger('session_complete');
  }, [platform.haptics, sessionAnswers.length, sessionDone]);

  // One ask per app session (`state/sessionAsks.ts`): the sync prompt first, then the swipe guide,
  // each holding the session only while it could still show. The sync prompt's slot decides its
  // own claim once its module is in; while the module loads, the prompt counts as wanted.
  const syncAskPending =
    hasDecks && syncProvider === 'none' && !deferredSyncPrompt.mod && !deferredSyncPrompt.failed;
  // A phone's very first study session puts the swipe guide first; the sync prompt then waits for
  // a later session (owner, 9 Dec 2026). Read purely during render and latch in the layout effect (#277).
  const firstSession = showSwipeGuide && hasDecks && peekFirstStudySession(platform.storage, state);
  useLayoutEffect(() => {
    if (showSwipeGuide && hasDecks) {
      commitFirstStudySession(platform.storage, firstSession);
    }
    if (firstSession) putAskFirst(platform.storage, 'swipe');
  }, [firstSession, hasDecks, platform.storage, showSwipeGuide]);
  useAskWanted(platform.storage, 'sync', deferredSyncPrompt.mod ? undefined : syncAskPending);
  useAskWanted(platform.storage, 'swipe', showSwipeGuide && !caughtUp);
  const swipeAskFree =
    useMayShowAsk(platform.storage, 'swipe') && (firstSession || !syncAskPending);
  const swipeGuideVisible = showSwipeGuide && swipeAskFree && !caughtUp && !filterPanelOpen;
  useMarkAskShown(platform.storage, 'swipe', swipeGuideVisible);

  if (decks.length === 0) {
    return (
      <Suspense fallback={null}>
        <LazyEmptyCollection
          storage={platform.storage}
          starterCatalogUrl={platform.starterCatalogUrl}
          collectionEmpty={state.decks.size === 0}
          openedFromAddDeviceLink={addDeviceLink !== undefined}
          onOpenLibrary={onOpenLibrary}
          onOpenSettings={onOpenSettings}
          onStartWithDeck={(deck) =>
            startOnboardingDeck(deck.slug, {
              getEventFactory,
              setActiveDeckId,
              emitEvents,
              platform,
            })
          }
        />
      </Suspense>
    );
  }

  return (
    <section
      className={`flex flex-col gap-3 sm:gap-4 short:gap-2 ${
        filterPanelOpen ? 'flex-none' : 'min-h-0 flex-1'
      }`}
    >
      {/* Top study header: Deck selector + Due counts + Quick actions */}
      <header className="flex flex-col gap-2">
        {/* Row 1: deck, Filter, study options, Edit — all scale to fill the row evenly. */}
        <div className="flex min-w-0 items-center gap-2">
          {/* A fixed "Study deck ▾" label over a themed native select (base-select where supported). */}
          <label className="relative inline-flex min-w-0 flex-auto items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg)] hover:bg-[var(--surface-2)] focus-within:border-[var(--accent)] pointer-coarse:min-h-11">
            <span aria-hidden="true" className="pointer-events-none truncate">
              Study deck ▾
            </span>
            <select
              aria-label="Select deck to study"
              value={activeDeckId ?? ''}
              onChange={(e) => {
                audio.stop();
                setActiveDeckId(e.target.value || undefined);
                setStudyFilter(undefined);
                e.currentTarget.blur();
              }}
              className="study-deck-select absolute inset-0 h-full w-full cursor-pointer opacity-0"
            >
              <option value="">All Decks</option>
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>

          {studyFilter ? (
            <span
              data-testid="study-filter-chip"
              className="inline-flex min-w-0 flex-auto items-center justify-between gap-1 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] py-1 pl-2.5 pr-1 text-xs font-semibold text-[var(--accent)] pointer-coarse:min-h-11"
            >
              <span className="truncate">{studyFilter.label}</span>
              <button
                type="button"
                data-testid="study-filter-clear"
                aria-label="Clear study filter"
                onClick={() => setStudyFilter(undefined)}
                className="shrink-0 rounded-full px-1 hover:bg-[var(--surface-2)]"
              >
                ×
              </button>
            </span>
          ) : (
            <button
              type="button"
              data-testid="study-filter-btn"
              aria-expanded={showFilterPanel === true}
              onClick={() => setShowFilterPanel((v) => v !== true)}
              title="Filter, study sets, custom study"
              className="min-w-0 flex-auto truncate rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-center text-xs font-medium text-[var(--fg)] hover:bg-[var(--surface-2)] pointer-coarse:min-h-11"
            >
              Filter
            </button>
          )}

          <StudyOptionsBar deckId={activeDeckId} studyFilter={studyFilter} />

          {/* Below 400 px, Edit moves into the ⋯ menu so the row stays on one line. */}
          {currentNote && (
            <>
              <button
                type="button"
                data-testid="study-edit"
                onClick={() => setEditingNote(currentNote)}
                title="Edit note (E)"
                className="min-w-0 flex-auto truncate rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-center text-xs font-medium text-[var(--fg)] hover:bg-[var(--surface-2)] pointer-coarse:min-h-11 max-[399px]:hidden"
              >
                Edit
              </button>
              <StudyMoreMenu onEdit={() => setEditingNote(currentNote)} />
            </>
          )}
        </div>

        {/* Row 2: due counts, then Ruby / Redo. Swipe right, Z or → goes back a card (no button). */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            aria-hidden="true"
            data-testid="study-counts"
            className="flex min-w-0 items-center gap-1.5 text-xs font-semibold tabular-nums"
          >
            <span
              data-testid="study-deck-name"
              className="truncate font-normal text-[var(--muted)]"
            >
              {decks.find((d) => d.id === activeDeckId)?.name ?? 'All decks'}
            </span>
            {/* Touch devices: "3 new", "5 learning", "12 due" (no hover tooltip there). The
              number keeps its own testid, so tests read it the same on every device. */}
            <span
              title="New cards"
              className="shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-sky-600 dark:text-sky-400"
            >
              <span data-testid="count-new">{counts.new}</span>
              {countWords && ' new'}
            </span>
            <span
              title={
                learningLater ? `Learning cards: ${learningCountText(counts)}` : 'Learning cards'
              }
              className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-600 dark:text-amber-400"
            >
              <span data-testid="count-learning">{counts.learning}</span>
              {countWords && ' learning'}
              {learningLater > 0 && (
                <span data-testid="count-learning-later">
                  {countWords ? ` · ${learningLater} later` : ` now · ${learningLater} later today`}
                </span>
              )}
            </span>
            <span
              title="Due review cards"
              className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-600 dark:text-emerald-400"
            >
              <span data-testid="count-due">{counts.due}</span>
              {countWords && ' due'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {showFuriganaToggle && (
              <button
                type="button"
                onClick={handleToggleFurigana}
                disabled={rubyFlagged}
                title={
                  rubyFlagged
                    ? 'This layout shows readings or bases only (set in Deck options)'
                    : 'Toggle furigana / reading hints (F)'
                }
                aria-pressed={!hideFrontRuby}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  !hideFrontRuby
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--fg)]'
                } disabled:opacity-40`}
              >
                {hideFrontRuby ? 'Ruby Off' : 'Ruby On'}
              </button>
            )}

            {canRedo && (
              <button
                type="button"
                data-testid="study-redo"
                onClick={handleRedo}
                title="Redo the undone review (Ctrl+Shift+Z)"
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--fg)] hover:bg-[var(--surface-2)]"
              >
                Redo
              </button>
            )}
          </div>
        </div>
      </header>

      <p data-testid="study-due-counts" className="sr-only">
        {dueCountsText(counts)}
      </p>
      <Suspense fallback={null}>
        <LazyStudyAnnouncer
          cardId={currentCard?.id}
          caughtUp={caughtUp}
          revealStep={revealStep}
          totalRevealSteps={totalRevealSteps}
          answerSeen={answerSeen}
          turn={turnCard}
          correct={evaluation?.correct}
          ratedAs={ratedAs?.showing === showing ? ratedAs.rating : undefined}
        />
      </Suspense>

      {filterPanelOpen && (
        <Suspense
          fallback={<div className="py-4 text-center text-xs text-[var(--muted)]">Loading…</div>}
        >
          <LazyStudyFilterPanel
            deckId={activeDeckId}
            onShowFilters={showFilterPanel === 'more' ? () => setShowFilterPanel(true) : undefined}
            onStart={(active) => {
              audio.stop();
              setStudyFilter({ ...active, scope: { deckId: activeDeckId } });
              setShowFilterPanel(false);
            }}
            onClose={() => setShowFilterPanel(false)}
          />
        </Suspense>
      )}

      {/* One-time OS Offline Voice Pack setup banner (§7.1) */}
      {audio.missingVoicePrompt && (
        <div
          role="status"
          data-testid="missing-voice-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <span className="flex-1">{audio.missingVoicePrompt.message}</span>
          <button
            type="button"
            data-testid="dismiss-missing-voice-btn"
            onClick={() => void audio.dismissMissingVoicePrompt()}
            className="rounded-lg border border-amber-500/40 bg-[var(--surface)] px-2.5 py-1 font-semibold text-[var(--fg)] hover:bg-[var(--surface-2)]"
          >
            Got it
          </button>
        </div>
      )}

      {/* Non-blocking Cloud TTS fallback toast */}
      {audio.lastAudioWarning && (
        <div
          role="status"
          data-testid="audio-warning-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--muted)]"
        >
          <span className="flex-1">{audio.lastAudioWarning}</span>
          <button
            type="button"
            data-testid="dismiss-audio-warning-btn"
            onClick={audio.dismissAudioWarning}
            className="rounded-lg border border-[var(--border)] px-2 py-0.5 font-medium text-[var(--fg)] hover:bg-[var(--surface-2)]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* One-time dismissible touch swipe tutorial hint (lazily loaded) */}
      {swipeGuideVisible && (
        <Suspense fallback={null}>
          <LazySwipeGuideBanner
            ratingMode={ratingMode}
            mapping={swipeMapping}
            onDismiss={() => {
              storeSwipeGuideDismissed(true);
              setShowSwipeGuide(false);
            }}
          />
        </Suspense>
      )}

      {/* Main Card Surface or Caught-Up State */}
      {/* While the filter panel is open the card stays mounted but hidden, so a half-typed answer
        or drawn strokes survive, and a hidden card takes no touches (the panel scrolls freely). */}
      {!(filterPanelOpen && caughtUp) &&
        !(syncPromptShown && caughtUp) &&
        (!currentCard || !currentNote || !currentLayout || !currentDeck ? (
          <Suspense fallback={null}>
            <LazyCaughtUpPanel
              nextLearningDueAt={nextLearningDueAt}
              nowMs={nowMs}
              tzOffsetMinutes={tzOffsetMinutes}
              state={state}
              stateVersion={stateVersion}
              sessionSummary={sessionSummary}
              studyFilter={studyFilter}
              buriedCount={queueResult.buriedNoteIds.size}
              canStudyAll={activeDeckId !== undefined}
              onStudyAll={() => setActiveDeckId(undefined)}
              onStudyMore={() => setShowFilterPanel('more')}
              onOpenLibrary={onOpenLibrary}
            />
          </Suspense>
        ) : (
          <div
            hidden={filterPanelOpen}
            className="flex min-h-0 flex-1 flex-col gap-3 short:flex-row"
          >
            <StudyCard
              answerMode={currentLayout.answer_mode}
              cardKey={showingKey}
              rubyDisplay={currentLayout.ruby_display}
              deckName={currentDeck.name}
              layoutLabel={layoutLabelFor(currentLayout, currentCard)}
              isRevealed={isRevealed}
              isExtrasOpen={isExtrasOpen}
              turnFace={turnCard && answerSeen ? revealStep : undefined}
              capturesFront={activeModePlugin.capturesFrontInteraction}
              canSwipe={canSwipeCard}
              canUndo={undoAvailable}
              bounceBack={bounceBack}
              onBounceEnd={() => setBounceBack(false)}
              scrollRef={cardScrollRef}
              hint={revealHint(
                isRevealed,
                isFullyRevealed,
                totalRevealSteps,
                activeModePlugin.capturesFrontInteraction,
                answerSeen,
                turnCard,
              )}
              swipe={swipe}
              swipeIntent={swipeIntent}
              swipeReady={swipeReady}
              swipeProgress={swipeProgress}
              showSpeaker={showSpeaker}
              onSpeak={handleSpeak}
              needsAiReview={needsAiReview}
              onMarkReviewed={() => markNoteReviewed(currentNote)}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
            >
              {/* Pluggable Answer Mode renderer (§5.2). A card that throws keeps the rating bar,
                so the queue can move past it (C2). */}
              <LazyErrorBoundary key={showingKey}>
                {activeModePlugin.render({
                  state,
                  card: currentCard,
                  note: currentNote,
                  deck: currentDeck,
                  layout: currentLayout,
                  noteType: currentNoteType,
                  fieldMetaByKey,
                  populatedRevealSteps,
                  revealStep,
                  isRevealed,
                  isFullyRevealed,
                  turned,
                  hideFrontRuby,
                  pinyinToneColors: state.preferences.pinyin_tone_colors,
                  studyDayIndex,
                  evaluation,
                  onRevealNext: handleRevealNext,
                  onEvaluateAndReveal: handleEvaluateAndReveal,
                  onSpeak: handleSpeak,
                })}
              </LazyErrorBoundary>
            </StudyCard>

            <RatingBar
              isRevealed={canRate}
              showRevealButton={showAnswerButton}
              isFullyRevealed={isFullyRevealed}
              revealStep={revealStep}
              totalRevealSteps={totalRevealSteps}
              turn={turnCard}
              ratingMode={ratingMode}
              suggestedRating={suggestedRating}
              intervals={intervals}
              practice={practising}
              onDismissRevealMoreHint={revealMoreHintDone ? undefined : dismissRevealMoreHint}
              ratingsHint={
                hideRatingButtons &&
                ratingsShownFor !== showing && (
                  <Suspense fallback={null}>
                    <LazyRatingSwipeHint
                      mapping={swipeMapping}
                      ratingMode={ratingMode}
                      onShowRatings={() => setRatingsShownFor(showing)}
                    />
                  </Suspense>
                )
              }
              onRevealNext={handleRevealNext}
              onRate={handleRate}
            />
          </div>
        ))}

      {/* Deferred onboarding sync step: after the first finished session, below every control.
          One stable position in both branches, so it is mounted while a card is on screen. While
          it shows, it stands in for "All caught up", which follows once it is answered. */}
      {deferredSyncPrompt.mod && (
        <deferredSyncPrompt.mod.DeferredSyncPromptSlot
          storage={platform.storage}
          provider={syncProvider}
          caughtUp={caughtUp}
          readyAtScreenMount={deferredSyncPrompt.readyAtMount}
          sessionReviewed={undoStack.length > 0}
          onOpenSettings={onOpenSettings}
          onShownChange={setSyncPromptShown}
        />
      )}

      {editingNote && (
        <Suspense fallback={null}>
          <LazyNoteEditDialog
            note={editingNote}
            noteType={deckNoteType(state, editingDeck)}
            {...(editingDeck?.source === undefined ? {} : { deckSource: editingDeck.source })}
            onSave={(note, fields, tags) => updateNote(note, fields, tags)}
            onClose={() => setEditingNote(null)}
          />
        </Suspense>
      )}
    </section>
  );
}
