import {
  computeDeckTopicProgress,
  deckGroupings,
  defaultGrouping,
  type TopicGrouping,
} from '@flash/core/stats';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BACK_DISMISS_PROPS, useBackDismiss } from '../layout/useBackDismiss.ts';
import { useApp } from '../state/AppContext.tsx';
import { useNow } from '../state/useNow.ts';
import { readGroupingChoice, storeGroupingChoice } from './groupingChoice.ts';
import { groupingLabel, mapLevel, resolvePath, type MapItem, type MapLevel } from './mapItems.ts';
import { MapLegend, TopicMap, TopicRows } from './TopicMap.tsx';
import { TopicSheet } from './TopicSheet.tsx';

type MapView = 'map' | 'list';

export interface DeckMapScreenProps {
  deckId: string;
  /** Opens Study on the deck; the map has set the filter by then. */
  onStudyDeck: (deckId: string) => void;
  /** Opens the deck's cards. */
  onViewCards?: ((deckId: string) => void) | undefined;
  onBack: () => void;
}

const QUIET_BUTTON =
  'min-h-11 rounded-lg px-2 text-sm font-medium text-[var(--muted)] hover:text-[var(--fg)]';

function ViewSwitch({
  view,
  onChange,
}: Readonly<{ view: MapView; onChange: (v: MapView) => void }>) {
  return (
    <fieldset className="flex rounded-xl border border-[var(--border)] p-0.5">
      <legend className="sr-only">Show topics as</legend>
      {(['map', 'list'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          data-testid={`map-view-${v}`}
          onClick={() => onChange(v)}
          className={`rounded-lg px-3 py-1 text-sm font-medium pointer-coarse:min-h-10 ${
            view === v ? 'bg-[var(--surface-2)] text-[var(--fg)]' : 'text-[var(--muted)]'
          }`}
        >
          {v === 'map' ? 'Map' : 'List'}
        </button>
      ))}
    </fieldset>
  );
}

/** Which of the deck's tag groups the map starts with. */
function GroupBy({
  groupings,
  value,
  onChange,
}: Readonly<{
  groupings: readonly TopicGrouping[];
  value: string;
  onChange: (key: string) => void;
}>) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="shrink-0 text-[var(--muted)]">Group by</span>
      <select
        data-testid="map-group-by"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 max-w-[16rem] min-w-0 truncate rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 font-medium text-[var(--fg)]"
      >
        {groupings.map((g) => (
          <option key={g.key ?? ''} value={g.key ?? ''}>
            {groupingLabel(g)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The way back up: the deck, then each open topic. The last one is where you are. */
function MapPath({
  names,
  onOpenLevel,
}: Readonly<{ names: readonly string[]; onOpenLevel: (depth: number) => void }>) {
  if (names.length < 2) return null;
  return (
    <nav aria-label="Topic path">
      <ol className="flex flex-wrap items-center gap-x-1 text-sm">
        {names.map((name, depth) => {
          const last = depth === names.length - 1;
          return (
            <li key={depth} className="flex min-w-0 items-center gap-1">
              {last ? (
                <span aria-current="location" className="px-1 font-semibold break-words">
                  {name}
                </span>
              ) : (
                <button
                  type="button"
                  data-testid={`map-path-${depth}`}
                  onClick={() => onOpenLevel(depth)}
                  className="min-h-11 rounded-lg px-1 text-left break-words text-[var(--accent)] underline-offset-2 hover:underline"
                >
                  {name}
                </button>
              )}
              {!last && (
                <span aria-hidden="true" className="text-[var(--muted)]">
                  ›
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function SuggestedNext({ item, onOpen }: Readonly<{ item: MapItem; onOpen: () => void }>) {
  return (
    <button
      type="button"
      data-testid="map-suggested"
      aria-haspopup="dialog"
      onClick={onOpen}
      className="flex min-h-11 w-full items-center gap-3 rounded-2xl border border-[var(--accent)] bg-[var(--surface)] px-4 py-2.5 text-left hover:bg-[var(--surface-2)]"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold break-words">{item.label}</span>
        <span className="block text-xs text-[var(--muted)]">{item.notes[0]}</span>
      </span>
      <span aria-hidden="true" className="text-[var(--muted)]">
        ›
      </span>
    </button>
  );
}

function EmptyMapNote({
  hasCards,
  onViewCards,
}: Readonly<{ hasCards: boolean; onViewCards: (() => void) | undefined }>) {
  return (
    <div data-testid="map-no-topics" className="flex flex-col items-center gap-2 text-center">
      <p className="text-sm text-[var(--muted)]">
        {hasCards ? 'Add tags to see topics here.' : 'This deck has no cards to study yet.'}
      </p>
      {onViewCards && (
        <button
          type="button"
          data-testid="map-view-cards"
          onClick={onViewCards}
          className="min-h-11 rounded-xl border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]"
        >
          View cards
        </button>
      )}
    </div>
  );
}

/**
 * One level. It is remounted for every level, so its heading takes focus and Android Back sees a
 * new panel to close each time.
 */
function LevelView({
  level,
  names,
  groupBy,
  view,
  lostSheets,
  onView,
  onOpen,
  onOpenLevel,
  onUp,
  onViewCards,
}: Readonly<{
  level: MapLevel;
  names: readonly string[];
  /** The Group by choice, on the deck's own level. */
  groupBy: ReactNode;
  view: MapView;
  /** Goes up when a sheet closes because its topic is gone: the heading then takes focus. */
  lostSheets: number;
  onView: (view: MapView) => void;
  onOpen: (item: MapItem) => void;
  onOpenLevel: (depth: number) => void;
  onUp: () => void;
  onViewCards: (() => void) | undefined;
}>) {
  const panelRef = useBackDismiss<HTMLElement>(onUp);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), [lostSheets]);
  const { centre, shown, more, suggested } = level;
  const hasTopics = shown.length > 0;
  return (
    <section
      ref={panelRef}
      {...BACK_DISMISS_PROPS}
      data-testid="deck-map"
      className="flex flex-col gap-3"
    >
      <div className="flex items-center gap-2">
        <button type="button" data-testid="map-back" onClick={onUp} className={QUIET_BUTTON}>
          ← Back
        </button>
        <span className="flex-1" />
        {hasTopics && <ViewSwitch view={view} onChange={onView} />}
      </div>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-xl font-bold tracking-tight break-words focus:outline-none"
      >
        {centre.label}
        <span className="sr-only"> topic map</span>
      </h1>
      <MapPath names={names} onOpenLevel={onOpenLevel} />
      {groupBy}
      {suggested && <SuggestedNext item={suggested} onOpen={() => onOpen(suggested)} />}
      {view === 'list' && hasTopics ? (
        <TopicRows label="Topics" items={[centre, ...shown, ...more]} onOpen={onOpen} />
      ) : (
        <>
          <TopicMap centre={centre} topics={shown} onOpen={onOpen} />
          {hasTopics && <MapLegend />}
          {more.length > 0 && (
            <div className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">More topics</h2>
              <TopicRows label="More topics" items={more} onOpen={onOpen} />
            </div>
          )}
        </>
      )}
      {!hasTopics && <EmptyMapNote hasCards={centre.counts.total > 0} onViewCards={onViewCards} />}
    </section>
  );
}

/** A deck's topics as a map: how well each is known, and a way to study it in two taps. */
export default function DeckMapScreen({
  deckId,
  onStudyDeck,
  onViewCards,
  onBack,
}: Readonly<DeckMapScreenProps>) {
  const { state, stateVersion } = useApp();
  const clock = useNow({ refreshOn: stateVersion });
  const [openKeys, setOpenKeys] = useState<readonly string[]>([]);
  const [view, setView] = useState<MapView>('map');
  const [sheetId, setSheetId] = useState<string>();
  const [lostSheets, setLostSheets] = useState(0);
  const [choice, setChoice] = useState(() => readGroupingChoice(deckId));

  const deck = state.decks.get(deckId);
  const deckName = deck?.name ?? 'Deck';
  const progress = useMemo(
    () => computeDeckTopicProgress(state, deckId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, stateVersion, deckId],
  );
  const groupings = useMemo(() => deckGroupings(progress), [progress]);
  // A chosen grouping can be gone since (retagged, synced): the map then picks one again.
  const chosen = groupings.find((g) => (g.key ?? '') === choice);
  const grouping = useMemo(
    () =>
      chosen ??
      defaultGrouping(progress, groupings) ?? {
        key: undefined,
        topics: [],
        rest: progress.noTopic,
      },
    [progress, groupings, chosen],
  );
  // Keep the pick while the map is open, so a synced card can't move someone out of a topic.
  if (!chosen && grouping.topics.length > 0) setChoice(grouping.key ?? '');
  const { path, level } = useMemo(() => {
    const open = resolvePath(grouping.topics, openKeys);
    const deckRef = { id: deckId, name: deckName };
    return {
      path: open,
      level: mapLevel(deckRef, progress.counts, grouping, open.at(-1), clock.nowMs),
    };
  }, [deckId, deckName, progress, grouping, openKeys, clock.nowMs]);
  const sheetItem = [level.centre, ...level.shown, ...level.more].find((i) => i.id === sheetId);
  // A sync can take away the open topic. Forget it, so it doesn't reopen if it comes back.
  if (path.length < openKeys.length) setOpenKeys(path.map((node) => node.key));
  if (sheetId !== undefined && !sheetItem) {
    setSheetId(undefined);
    setLostSheets(lostSheets + 1);
  }
  const sheetLabel = sheetItem?.label ?? '';
  const sheetFilter = sheetItem?.filter;
  const target = useMemo(
    () => ({ deckId, label: sheetLabel, filter: sheetFilter }),
    [deckId, sheetLabel, sheetFilter],
  );

  const openLevel = (keys: readonly string[]) => {
    setSheetId(undefined);
    setOpenKeys(keys);
  };
  const keys = path.map((node) => node.key);
  const topicKey = sheetItem?.topicKey;

  return (
    <>
      <LevelView
        key={keys.at(-1) ?? ''}
        level={level}
        names={[deckName, ...path.map((node) => node.label)]}
        groupBy={
          path.length === 0 &&
          groupings.length > 1 && (
            <GroupBy
              groupings={groupings}
              value={grouping.key ?? ''}
              onChange={(key) => {
                setChoice(key);
                storeGroupingChoice(deckId, key);
              }}
            />
          )
        }
        view={view}
        lostSheets={lostSheets}
        onView={setView}
        onOpen={(item) => setSheetId(item.id)}
        onOpenLevel={(depth) => openLevel(keys.slice(0, depth))}
        onUp={() => (keys.length > 0 ? openLevel(keys.slice(0, -1)) : onBack())}
        onViewCards={onViewCards && (() => onViewCards(deckId))}
      />
      {sheetItem && (
        <TopicSheet
          key={sheetItem.id}
          target={target}
          noun={sheetItem.noun}
          counts={sheetItem.counts}
          notes={sheetItem.notes}
          subtopics={sheetItem.subtopics}
          wordIds={sheetItem.wordIds}
          clock={clock}
          onOpenSubtopics={() => {
            if (topicKey !== undefined) openLevel([...keys, topicKey]);
          }}
          onStudy={() => onStudyDeck(deckId)}
          onClose={() => setSheetId(undefined)}
        />
      )}
    </>
  );
}
