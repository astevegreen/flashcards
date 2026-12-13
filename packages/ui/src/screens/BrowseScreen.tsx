import {
  compareCodeUnits,
  filterBrowseNoteIds,
  isCardSuspended,
  isLeechCard,
  isNoteInShownDeck,
  LEECH_CATEGORY,
  listCategories,
  normalizeCardFilter,
  normalizeTagList,
  noteMatchesSearchText,
  stripCloze,
  type CardStateKind,
  type CategoryCriterion,
  type KnownEvent,
  type Note,
  deckNoteType,
  noteField,
} from '@flash/core';
import { Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useFixedRowWindow } from '../browse/useFixedRowWindow.ts';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { NoteEditDialog } from '../components/NoteEditDialog.tsx';
import { RichText } from '../components/RichText.tsx';
import { useApp } from '../state/AppContext.tsx';
import { primaryDrawLang } from '../drawing/useDrawScripts.ts';
import { useActiveLanguages } from '../state/useActiveLanguages.ts';
import { useNow } from '../state/useNow.ts';
import { CategoryPicker } from '../study/CategoryPicker.tsx';
import { setBrowseFilter } from '../study/filterStore.ts';

type BrowseFilterValue = '' | CardStateKind | 'ai_unreviewed' | 'archived';

const STATE_FILTER_OPTIONS: ReadonlyArray<{ value: CardStateKind; label: string }> = [
  { value: 'new', label: 'New' },
  { value: 'learning', label: 'Learning' },
  { value: 'due', label: 'Due today' },
  { value: 'review', label: 'Review' },
  { value: 'suspended', label: 'Hidden from study' },
  { value: 'leech', label: 'Leech' },
  { value: 'empty', label: 'Empty' },
];

const isUnreviewedAiNote = (note: Note) =>
  note.provenance.source === 'ai' && !note.provenance.reviewed;

const LazyDictionaryPanel = lazyWithRetry(() =>
  import('../dictionary/DictionaryPanel.tsx').then((m) => ({ default: m.DictionaryPanel })),
);
const LazyDrawLookupPanel = lazyWithRetry(() =>
  import('../drawing/DrawLookupPanel.tsx').then((m) => ({ default: m.DrawLookupPanel })),
);
const LazyTagsGuidePanel = lazyWithRetry(
  () => import('../browse/TagsGuidePanel.tsx').then((m) => ({ default: m.TagsGuidePanel })),
  { closeWith: 'onDismiss' },
);
const LazyTagManagerPanel = lazyWithRetry(
  () => import('../browse/TagManagerPanel.tsx').then((m) => ({ default: m.TagManagerPanel })),
  { closeWith: 'onClose' },
);
const LazyDuplicateFinderPanel = lazyWithRetry(
  () =>
    import('../browse/DuplicateFinderPanel.tsx').then((m) => ({
      default: m.DuplicateFinderPanel,
    })),
  { closeWith: 'onClose' },
);
const LazyBulkEditBar = lazyWithRetry(() =>
  import('../browse/BulkEditBar.tsx').then((m) => ({ default: m.BulkEditBar })),
);
const LazyNoteDetailPane = lazyWithRetry(() =>
  import('../browse/NoteDetailPane.tsx').then((m) => ({ default: m.NoteDetailPane })),
);
const LazyAddNoteDialog = lazyWithRetry(
  () => import('../browse/AddNoteDialog.tsx').then((m) => ({ default: m.AddNoteDialog })),
  { closeWith: 'onClose' },
);

/** Selected split-view row: highlighted only once the detail pane is beside the list. */
const SELECTED_BROWSE_ROW_CLASS = '@3xl:bg-[var(--accent-soft)]';

/** Every Browse row is this tall (px); the list renders only the rows in view (§8). */
const BROWSE_ROW_HEIGHT = 74;
/** Rows rendered above and below the viewport, so a fast scroll shows no blank band. */
const BROWSE_ROW_OVERSCAN = 8;

export interface BrowseScreenProps {
  onOpenSettings?: () => void;
  /** Deck id passed when navigating here via "View words" on a deck row. */
  initialDeckId?: string;
  /** Bumped each time a deck-filter navigation occurs so re-selecting works cleanly. */
  initialDeckNonce?: number;
}

/** True when the visible list is non-empty and every visible note is selected. */
function isEveryNoteSelected(visibleCount: number, selectedCount: number): boolean {
  return visibleCount > 0 && selectedCount === visibleCount;
}

/** Short accessible name for a row checkbox: the first field's text, trimmed. */
function noteSelectLabel(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t === '') return 'note';
  return t.length > 60 ? `${t.slice(0, 60)}...` : t;
}

export function BrowseScreen({
  onOpenSettings,
  initialDeckId,
  initialDeckNonce,
}: BrowseScreenProps = {}) {
  const {
    state,
    stateVersion,
    updateNote,
    setNoteArchived,
    markNoteReviewed,
    emitEvents,
    getEventFactory,
  } = useApp();
  const active = useActiveLanguages();
  const [browseMode, setBrowseMode] = useState<'notes' | 'dictionary'>('notes');
  const [query, setQuery] = useState('');
  const [deckFilter, setDeckFilter] = useState(initialDeckId ?? '');

  // A "View words" navigation (new deck id or nonce) re-applies its deck filter, adjusted during
  // render rather than from an effect, so the list never renders a frame with the old filter.
  const [deckNavigation, setDeckNavigation] = useState({ initialDeckId, initialDeckNonce });
  if (
    deckNavigation.initialDeckId !== initialDeckId ||
    deckNavigation.initialDeckNonce !== initialDeckNonce
  ) {
    setDeckNavigation({ initialDeckId, initialDeckNonce });
    if (initialDeckId !== undefined) {
      setDeckFilter(initialDeckId);
      setBrowseMode('notes');
    }
  }
  const [categoryFilter, setCategoryFilter] = useState<CategoryCriterion | undefined>(undefined);
  const [browseFilterValue, setBrowseFilterValue] = useState<BrowseFilterValue>('');
  const stateFilter: CardStateKind | '' =
    browseFilterValue !== 'ai_unreviewed' && browseFilterValue !== 'archived'
      ? browseFilterValue
      : '';
  const needsReviewOnly = browseFilterValue === 'ai_unreviewed';
  const showArchivedOnly = browseFilterValue === 'archived';
  const [showNotesDraw, setShowNotesDraw] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [addingCard, setAddingCard] = useState(false);
  const [showTagManager, setShowTagManager] = useState(false);
  const [showTagsGuide, setShowTagsGuide] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  // Bulk edit selection (Phase 9). Only notes in the visible list count; see `selectedVisible`.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  // The list's scroll container, from a callback ref: the row window reads its offset and height.
  const [listElement, setListElement] = useState<HTMLDivElement | null>(null);
  // Tablet / desktop list + detail split view (Phase 13): the detail pane shows this note.
  const [detailNoteId, setDetailNoteId] = useState<string | null>(null);

  const decks = useMemo(
    () =>
      [...state.decks.values()]
        .filter((d) => !d.archived)
        .sort((a, b) => compareCodeUnits(a.name, b.name) || compareCodeUnits(a.id, b.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion],
  );

  // Phase 9 shared filter model (decks + categories + card state), also offered in Study.
  const cardFilter = useMemo(
    () =>
      normalizeCardFilter({
        deckIds: deckFilter ? [deckFilter] : [],
        categories: categoryFilter,
        states: stateFilter ? [stateFilter] : [],
      }),
    [deckFilter, categoryFilter, stateFilter],
  );

  useEffect(() => {
    setBrowseFilter(cardFilter);
  }, [cardFilter]);

  const categories = useMemo(
    () => listCategories(state, deckFilter ? { deckIds: [deckFilter] } : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, deckFilter],
  );

  const leechCategory = useMemo(() => {
    const leechNotes = new Set<string>();
    for (const card of state.cards.values()) {
      if (deckFilter && card.deck_id !== deckFilter) continue;
      if (isLeechCard(card)) leechNotes.add(card.note_id);
    }
    // A real `leech` tag (e.g. from an Anki import) is already listed with the note tags.
    return leechNotes.size > 0 && !categories.some((c) => c.tag === LEECH_CATEGORY)
      ? [{ tag: LEECH_CATEGORY, noteCount: leechNotes.size }]
      : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, stateVersion, deckFilter, categories]);

  const needsReviewCount = useMemo(() => {
    let count = 0;
    for (const note of state.notes.values()) {
      if (note.archived || !isNoteInShownDeck(state, note)) continue;
      if (deckFilter && note.deck_id !== deckFilter) continue;
      if (note.provenance.source === 'ai' && !note.provenance.reviewed) {
        count += 1;
      }
    }
    return count;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, stateVersion, deckFilter]);

  const archivedNotesCount = useMemo(() => {
    let count = 0;
    for (const note of state.notes.values()) {
      if (!note.archived || !isNoteInShownDeck(state, note)) continue;
      if (deckFilter && note.deck_id !== deckFilter) continue;
      count += 1;
    }
    return count;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, stateVersion, deckFilter]);

  // Typing stays responsive on a large collection: the list filters on the deferred query, which
  // React lets lag behind a fast typist (P9).
  const deferredQuery = useDeferredValue(query);
  // The clock "Due today" filters on, read outside render (React Compiler purity rule). Only that
  // filter reads it (Browse sets no performance criteria), so every other filter gets a fixed 0
  // and the list is not filtered again on each clock tick or on the clock's catch-up render.
  const clock = useNow({ refreshOn: stateVersion });
  const filtersOnClock = stateFilter === 'due';
  const filterNowMs = filtersOnClock ? clock.nowMs : 0;
  const filterTzOffsetMinutes = filtersOnClock ? clock.tzOffsetMinutes : 0;
  const filteredNotes = useMemo(() => {
    // "Due today" leaves suspended cards out, like Study (Phase 9).
    const matchingNoteIds = filterBrowseNoteIds(
      state,
      cardFilter,
      { nowMs: filterNowMs, tzOffsetMinutes: filterTzOffsetMinutes },
      { archived: showArchivedOnly },
    );
    const list: Note[] = [];
    for (const note of state.notes.values()) {
      if (!matchingNoteIds.has(note.id)) continue;
      if (needsReviewOnly && !isUnreviewedAiNote(note)) continue;
      // One search rule with MCP `search_notes` (core `noteMatchesSearchText`).
      if (!noteMatchesSearchText(note, deferredQuery)) continue;
      list.push(note);
    }
    list.sort((a, b) => a.created_order - b.created_order || (a.id < b.id ? -1 : 1));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state,
    stateVersion,
    filterNowMs,
    filterTzOffsetMinutes,
    deferredQuery,
    cardFilter,
    needsReviewOnly,
    showArchivedOnly,
  ]);

  /** Suspends / unsuspends every card of a note (one `CardSuspended` event per changed card). */
  const setNoteCardsSuspended = (noteId: string, suspended: boolean) => {
    const cardIds = [...(state.cardIdsByNote.get(noteId) ?? [])].sort(compareCodeUnits);
    const factory = getEventFactory();
    const nowMs = Date.now();
    const events: KnownEvent[] = [];
    for (const cardId of cardIds) {
      if (isCardSuspended(state, cardId) === suspended) continue;
      const type = suspended ? 'CardSuspended' : 'CardUnsuspended';
      events.push(factory.create(type, { card_id: cardId }, nowMs));
    }
    emitEvents(events);
  };

  const selectedVisible = useMemo(
    () => filteredNotes.filter((n) => selected.has(n.id)).map((n) => n.id),
    [filteredNotes, selected],
  );
  const allVisibleSelected = isEveryNoteSelected(filteredNotes.length, selectedVisible.length);

  const toggleSelected = (noteId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) for (const n of filteredNotes) next.delete(n.id);
      else for (const n of filteredNotes) next.add(n.id);
      return next;
    });
  };

  const detailNote = filteredNotes.find((n) => n.id === detailNoteId) ?? filteredNotes[0];

  const rowWindow = useFixedRowWindow(
    listElement,
    filteredNotes.length,
    BROWSE_ROW_HEIGHT,
    BROWSE_ROW_OVERSCAN,
  );

  return (
    <section className="@container flex flex-1 flex-col gap-4">
      <div className="flex flex-col gap-2.5">
        {/* Row 1: Title + Add card */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight">
              {browseMode === 'notes' ? (
                <>
                  Library{' '}
                  <span className="text-sm font-normal text-[var(--muted)]">
                    ({filteredNotes.length})
                  </span>
                </>
              ) : (
                'Dictionary & Draw'
              )}
            </h1>
            {browseMode === 'notes' && (
              <p className="text-xs text-[var(--muted)]">
                Every word in your decks: search, edit, tag and clean up.
              </p>
            )}
          </div>

          {browseMode === 'notes' && (
            <button
              type="button"
              data-testid="browse-add-card"
              disabled={decks.length === 0}
              title={decks.length === 0 ? 'Create a deck first' : undefined}
              onClick={() => setAddingCard(true)}
              className="min-h-10 shrink-0 rounded-xl border border-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40"
            >
              + Add card
            </button>
          )}
        </div>

        {/* Row 2: Mode switcher: My cards | Dictionary & Draw (§6.3, §6.4) */}
        <div
          role="tablist"
          aria-label="Library mode"
          className="grid w-full grid-cols-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs font-semibold sm:inline-flex sm:w-auto sm:self-start"
        >
          <button
            type="button"
            role="tab"
            aria-selected={browseMode === 'notes'}
            data-testid="browse-tab-notes"
            onClick={() => setBrowseMode('notes')}
            className={`min-h-10 rounded-lg px-3 py-1.5 transition-colors ${
              browseMode === 'notes'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--fg)]'
            }`}
          >
            My cards
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={browseMode === 'dictionary'}
            data-testid="browse-tab-dictionary"
            onClick={() => setBrowseMode('dictionary')}
            className={`min-h-10 rounded-lg px-3 py-1.5 transition-colors ${
              browseMode === 'dictionary'
                ? 'bg-[var(--accent)] text-white'
                : 'text-[var(--muted)] hover:text-[var(--fg)]'
            }`}
          >
            Dictionary &amp; Draw
          </button>
        </div>

        {browseMode === 'notes' && (
          <div className="flex flex-col gap-2">
            {/* Row 3: Search + Draw */}
            <div className="flex items-center gap-2">
              <input
                type="search"
                enterKeyHint="search"
                aria-label="Search notes by text or tag"
                placeholder="Search fields or #tags..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm sm:max-w-xs"
              />
              {active.hasFeature('handwriting') && (
                <button
                  type="button"
                  data-testid="browse-notes-draw-btn"
                  aria-pressed={showNotesDraw}
                  onClick={() => setShowNotesDraw((v) => !v)}
                  title="Draw a character to filter notes"
                  className={`min-h-11 shrink-0 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                    showNotesDraw
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--fg)]'
                  }`}
                >
                  ✎ Draw
                </button>
              )}
            </div>

            {/* Row 4: Deck + Filter selects (2-column grid on phones, stacked label for full select width) */}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-[var(--muted)] sm:flex-none sm:flex-row sm:items-center sm:gap-1.5">
                <span data-testid="browse-deck-filter-label" className="shrink-0">
                  Deck
                </span>
                <select
                  aria-label="Filter by deck"
                  value={deckFilter}
                  onChange={(e) => setDeckFilter(e.target.value)}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm font-normal text-[var(--fg)] sm:w-auto sm:flex-1"
                >
                  <option value="">All Decks</option>
                  {decks.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-[var(--muted)] sm:flex-none sm:flex-row sm:items-center sm:gap-1.5">
                <span data-testid="browse-state-filter-label" className="shrink-0">
                  Filter
                </span>
                <select
                  aria-label="Filter cards"
                  data-testid="browse-state-filter"
                  value={browseFilterValue}
                  onChange={(e) => {
                    const next = e.target.value as BrowseFilterValue;
                    if ((next === 'archived') !== (browseFilterValue === 'archived')) {
                      setSelected(new Set());
                    }
                    setBrowseFilterValue(next);
                  }}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm font-normal text-[var(--fg)] sm:w-auto sm:flex-1"
                >
                  <option value="">All cards</option>
                  {STATE_FILTER_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                  <option value="ai_unreviewed">AI cards to check ({needsReviewCount})</option>
                  {(archivedNotesCount > 0 || showArchivedOnly) && (
                    <option value="archived">Archived ({archivedNotesCount})</option>
                  )}
                </select>
              </label>
            </div>

            {needsReviewOnly && (
              <p
                data-testid="browse-ai-filter-hint"
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
              >
                AI-generated cards waiting for your review. Open a card to verify it, or tap Mark
                checked.
              </p>
            )}
            {showArchivedOnly && (
              <p
                data-testid="browse-archived-filter-hint"
                className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-xs text-[var(--muted)]"
              >
                Archived cards come from notes you archived or rows removed during a linked file
                refresh. Restore any card to study it again.
              </p>
            )}
          </div>
        )}
      </div>

      {browseMode === 'dictionary' ? (
        <Suspense
          fallback={
            <div className="py-12 text-center text-sm text-[var(--muted)]">
              Loading offline dictionary…
            </div>
          }
        >
          <LazyDictionaryPanel
            initialQuery={query}
            {...(onOpenSettings ? { onOpenSettings } : {})}
          />
        </Suspense>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {/* Its own full-width row, so the open tag list uses the whole content width instead
                of the space the buttons leave; the Tags toggle keeps its natural width. */}
            <div
              data-testid="browse-category-row"
              className="w-full min-w-0 [&>div>button:first-child]:self-start"
            >
              <CategoryPicker
                categories={categories}
                virtualCategories={leechCategory}
                value={categoryFilter}
                onChange={setCategoryFilter}
                testIdPrefix="browse-category"
              />
            </div>
            <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <button
                type="button"
                data-testid="open-tag-manager"
                aria-expanded={showTagManager}
                onClick={() => {
                  setShowTagManager((v) => !v);
                  setShowTagsGuide(false);
                }}
                className="min-h-10 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--fg)]"
              >
                Manage tags
              </button>
              <button
                type="button"
                data-testid="open-tags-guide"
                aria-expanded={showTagsGuide}
                onClick={() => {
                  setShowTagsGuide((v) => !v);
                  setShowTagManager(false);
                }}
                className="min-h-10 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--fg)]"
              >
                How tags work
              </button>
              <button
                type="button"
                data-testid="open-duplicate-finder"
                aria-expanded={showDuplicates}
                onClick={() => setShowDuplicates((v) => !v)}
                className="min-h-10 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-center text-xs font-semibold text-[var(--muted)] hover:text-[var(--fg)]"
              >
                Find duplicates
              </button>
            </div>
          </div>

          {showDuplicates && (
            <Suspense
              fallback={
                <div className="py-6 text-center text-xs text-[var(--muted)]">
                  Looking for duplicates…
                </div>
              }
            >
              <LazyDuplicateFinderPanel
                onOpen={setEditingNote}
                onClose={() => setShowDuplicates(false)}
              />
            </Suspense>
          )}

          {showTagsGuide && (
            <Suspense fallback={null}>
              <LazyTagsGuidePanel onDismiss={() => setShowTagsGuide(false)} />
            </Suspense>
          )}

          {showTagManager && (
            <Suspense
              fallback={
                <div className="py-6 text-center text-xs text-[var(--muted)]">Loading tags…</div>
              }
            >
              <LazyTagManagerPanel onClose={() => setShowTagManager(false)} />
            </Suspense>
          )}

          {showNotesDraw && active.hasFeature('handwriting') && (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <Suspense
                fallback={
                  <div className="py-6 text-center text-xs text-[var(--muted)]">
                    Loading handwriting canvas…
                  </div>
                }
              >
                <LazyDrawLookupPanel
                  lang={primaryDrawLang(active.hasLanguage)}
                  size={200}
                  onSelectCandidate={(ch) => setQuery(ch)}
                  testIdPrefix="notes-draw-lookup"
                />
              </Suspense>
            </div>
          )}

          <div className="flex items-center gap-2 px-1 text-xs text-[var(--muted)]">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                data-testid="browse-select-all"
                aria-label="Select all visible notes"
                checked={allVisibleSelected}
                disabled={filteredNotes.length === 0}
                onChange={toggleSelectAllVisible}
              />
              Select all ({filteredNotes.length})
            </label>
          </div>

          {selectedVisible.length > 0 && (
            <Suspense fallback={null}>
              <LazyBulkEditBar
                noteIds={selectedVisible}
                showingArchived={showArchivedOnly}
                onClear={() => setSelected(new Set())}
              />
            </Suspense>
          )}

          {/* Virtualized scroll container (§8); 3/5 of the width in the split view */}
          <div
            ref={setListElement}
            data-testid="browse-list"
            className="h-[calc(100dvh-13rem)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] @3xl:w-[calc(60%-0.375rem)]"
          >
            {filteredNotes.length === 0 ? (
              <div className="flex h-full items-center justify-center p-8 text-sm text-[var(--muted)]">
                No matching notes found.
              </div>
            ) : (
              <div
                role="list"
                aria-label="Notes"
                style={{
                  height: `${rowWindow.totalHeight}px`,
                  width: '100%',
                  position: 'relative',
                }}
              >
                {filteredNotes.slice(rowWindow.start, rowWindow.end).map((note, offset) => {
                  const rowTop = (rowWindow.start + offset) * BROWSE_ROW_HEIGHT;
                  const deck = state.decks.get(note.deck_id);
                  const nt = deckNoteType(state, deck);
                  const primaryKey = nt?.fields[0]?.key ?? Object.keys(note.fields)[0] ?? '';
                  const secondaryKey =
                    nt?.fields.find(
                      (f) =>
                        f.key === 'meaning' || f.key === 'translation' || f.key === 'explanation',
                    )?.key ??
                    nt?.fields[1]?.key ??
                    Object.keys(note.fields)[1] ??
                    '';
                  const primaryLang = nt?.fields[0]?.lang ?? deck?.language ?? 'en';
                  const secondaryMeta = nt?.fields.find((f) => f.key === secondaryKey);
                  const needsReview = note.provenance.source === 'ai' && !note.provenance.reviewed;
                  const noteCardIds = state.cardIdsByNote.get(note.id);
                  const cardCount = noteCardIds?.size ?? 0;
                  let suspendedCount = 0;
                  let emptyCount = 0;
                  let isLeech = false;
                  for (const cardId of noteCardIds ?? []) {
                    if (isCardSuspended(state, cardId)) suspendedCount += 1;
                    const card = state.cards.get(cardId);
                    if (card && isLeechCard(card)) isLeech = true;
                    if (card?.empty === true) emptyCount += 1;
                  }
                  const allSuspended = cardCount > 0 && suspendedCount === cardCount;

                  return (
                    <div
                      key={note.id}
                      role="listitem"
                      aria-setsize={filteredNotes.length}
                      aria-posinset={rowWindow.start + offset + 1}
                      data-testid={`browse-row-${note.id}`}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${BROWSE_ROW_HEIGHT}px`,
                        transform: `translateY(${rowTop}px)`,
                      }}
                      data-selected={detailNote?.id === note.id ? 'true' : undefined}
                      className={`flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 ${
                        detailNote?.id === note.id ? SELECTED_BROWSE_ROW_CLASS : ''
                      }`}
                    >
                      <label className="touch-hit -ml-2 flex h-full shrink-0 cursor-pointer items-center justify-center px-2">
                        <input
                          type="checkbox"
                          data-testid={`browse-select-${note.id}`}
                          aria-label={`Select ${noteSelectLabel(stripCloze(noteField(note, primaryKey) ?? ''))}`}
                          checked={selected.has(note.id)}
                          onChange={() => toggleSelected(note.id)}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setEditingNote(note)}
                        className="flex h-full min-w-0 flex-1 items-center justify-between gap-4 text-left hover:opacity-80"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-base font-medium">
                            <RichText
                              text={stripCloze(noteField(note, primaryKey) ?? '(empty)')}
                              lang={primaryLang}
                              hideRuby={false}
                              pinyinToneColors={state.preferences.pinyin_tone_colors}
                            />
                          </div>
                          <div className="truncate text-xs text-[var(--muted)]">
                            <RichText
                              text={stripCloze(noteField(note, secondaryKey) ?? '')}
                              lang={secondaryMeta?.lang ?? 'en'}
                              hideRuby={false}
                              pinyinToneColors={state.preferences.pinyin_tone_colors}
                            />
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {needsReview && (
                            <span
                              data-testid="browse-needs-review-badge"
                              className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                            >
                              Check AI card
                            </span>
                          )}
                          {suspendedCount > 0 && (
                            <span
                              data-testid="browse-suspended-badge"
                              className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--muted)]"
                            >
                              {allSuspended ? 'Hidden from study' : `${suspendedCount} hidden`}
                            </span>
                          )}
                          {emptyCount > 0 && (
                            <span
                              data-testid="browse-empty-badge"
                              title="A field this card needs is empty, so it is not studied. Its history is kept."
                              className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--muted)]"
                            >
                              {emptyCount === 1 ? 'Empty' : `${emptyCount} empty`}
                            </span>
                          )}
                          {isLeech && (
                            <span
                              data-testid="browse-leech-badge"
                              className="rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                            >
                              Leech
                            </span>
                          )}
                          {note.tags.slice(0, 2).map((tag) => (
                            <span
                              key={tag}
                              className="hidden rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--muted)] sm:inline @3xl:hidden"
                            >
                              #{tag}
                            </span>
                          ))}
                          <span className="rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                            {deck?.language ?? ''}
                          </span>
                        </div>
                      </button>

                      {/* Split view: picks the note shown in the detail pane (keyboard / D-pad too) */}
                      <button
                        type="button"
                        data-testid={`browse-show-${note.id}`}
                        aria-pressed={detailNote?.id === note.id}
                        onClick={() => setDetailNoteId(note.id)}
                        className="hidden shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-semibold text-[var(--fg)] hover:border-[var(--accent)] @3xl:inline-flex"
                      >
                        Details
                      </button>

                      {note.archived && (
                        <button
                          type="button"
                          data-testid={`browse-restore-note-${note.id}`}
                          onClick={() => setNoteArchived(note.id, false)}
                          className="shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-semibold text-[var(--fg)] hover:opacity-90"
                        >
                          Restore
                        </button>
                      )}

                      {!note.archived && cardCount > 0 && (
                        <button
                          type="button"
                          data-testid={`browse-suspend-note-${note.id}`}
                          aria-pressed={allSuspended}
                          title={
                            allSuspended
                              ? 'Put these cards back into Study'
                              : 'Keep these cards out of Study until you show them again'
                          }
                          onClick={() => setNoteCardsSuspended(note.id, !allSuspended)}
                          // Two lines on a phone, so the word keeps its width.
                          className="w-20 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1 text-[11px] leading-tight font-semibold text-[var(--fg)] hover:opacity-90 sm:w-auto sm:px-2.5"
                        >
                          {allSuspended ? 'Show in study' : 'Hide from study'}
                        </button>
                      )}

                      {needsReview && !note.archived && (
                        <button
                          type="button"
                          data-testid={`browse-mark-reviewed-${note.id}`}
                          onClick={() => markNoteReviewed(note)}
                          className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                        >
                          Mark checked
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Split view detail pane: beside the list (pulled up by the list height + gap) */}
          {detailNote && (
            <div className="hidden @3xl:-mt-[calc(100dvh-12rem)] @3xl:ml-[calc(60%+0.375rem)] @3xl:block @3xl:h-[calc(100dvh-13rem)] @3xl:overflow-y-auto">
              <Suspense fallback={null}>
                <LazyNoteDetailPane note={detailNote} onEdit={setEditingNote} />
              </Suspense>
            </div>
          )}

          <NoteEditDialog
            note={editingNote}
            noteType={
              editingNote
                ? state.noteTypes.get(state.decks.get(editingNote.deck_id)?.note_type_id ?? '')
                : undefined
            }
            {...(editingNote && state.decks.get(editingNote.deck_id)?.source !== undefined
              ? { deckSource: state.decks.get(editingNote.deck_id)?.source }
              : {})}
            onSave={(note, fields, tags) =>
              updateNote(note, fields, tags && normalizeTagList(tags))
            }
            onClose={() => setEditingNote(null)}
          />

          {addingCard && (
            <Suspense fallback={null}>
              <LazyAddNoteDialog
                deckId={decks.some((d) => d.id === deckFilter) ? deckFilter : undefined}
                onClose={() => setAddingCard(false)}
              />
            </Suspense>
          )}
        </>
      )}
    </section>
  );
}
