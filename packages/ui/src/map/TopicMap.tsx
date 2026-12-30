import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { BUBBLE_ZONE, bubbleRadius, CENTRE_RADIUS, layoutMap, type MapPoint } from './mapLayout.ts';
import type { MapItem } from './mapItems.ts';
import {
  masteredText,
  stateCountsText,
  StateMark,
  StateRing,
  TOPIC_STATES,
} from './topicStates.tsx';

/** Used until the map has been measured, and where nothing has a size (tests). */
const FALLBACK_WIDTH = 320;
const BASE_FONT_PX = 16;

interface MapSize {
  width: number;
  textScale: number;
}

/** The map's own width and the reader's text size, kept current as the window changes. */
function useMapSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<MapSize>({ width: FALLBACK_WIDTH, textScale: 1 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const width = el.clientWidth || FALLBACK_WIDTH;
      const rootPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const textScale = Math.max(1, (rootPx || BASE_FONT_PX) / BASE_FONT_PX);
      setSize((prev) =>
        prev.width === width && prev.textScale === textScale ? prev : { width, textScale },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

export function ItemBadge({ item }: Readonly<{ item: MapItem }>) {
  if (item.suggested) {
    return (
      <span className="inline-block max-w-full truncate align-middle rounded-full bg-[var(--accent)] px-1.5 text-[0.625rem] leading-4 font-semibold text-[var(--on-accent)]">
        Suggested next
      </span>
    );
  }
  if (!item.overlooked) return null;
  return (
    <span className="inline-block max-w-full truncate align-middle rounded-full border border-[var(--muted)] px-1.5 text-[0.625rem] leading-[0.875rem] font-semibold text-[var(--fg)]">
      Overlooked
    </span>
  );
}

const describeItem = (item: MapItem): string =>
  [
    item.label,
    masteredText(item.counts),
    stateCountsText(item.counts),
    ...(item.suggested ? ['suggested next'] : []),
    ...(item.overlooked ? ['overlooked'] : []),
  ].join('. ');

function Bubble({
  item,
  radius,
  style,
  onOpen,
}: Readonly<{
  item: MapItem;
  radius: number;
  style: CSSProperties;
  onOpen: (item: MapItem) => void;
}>) {
  return (
    <button
      type="button"
      data-testid={`map-topic-${item.id}`}
      aria-label={describeItem(item)}
      aria-haspopup="dialog"
      title={item.label}
      onClick={() => onOpen(item)}
      style={style}
      className="absolute flex flex-col items-center overflow-hidden rounded-xl px-0.5 text-center hover:bg-[var(--surface-2)]"
    >
      <span className="flex shrink-0 items-center" style={{ height: BUBBLE_ZONE }}>
        <StateRing counts={item.counts} radius={radius} tinted={radius === CENTRE_RADIUS} />
      </span>
      <span
        data-map-label
        className="line-clamp-2 max-w-full text-xs leading-[0.9375rem] font-semibold break-words"
      >
        {item.label}
      </span>
      <span className="text-[0.6875rem] leading-[0.875rem] text-[var(--muted)]">
        {masteredText(item.counts)}
      </span>
      <ItemBadge item={item} />
    </button>
  );
}

/** The bubbles of one level: what is at the centre, and its topics around it. */
export function TopicMap({
  centre,
  topics,
  onOpen,
}: Readonly<{
  centre: MapItem;
  topics: readonly MapItem[];
  onOpen: (item: MapItem) => void;
}>) {
  const { ref, size } = useMapSize();
  const layout = layoutMap(
    topics.length,
    size.width,
    size.textScale,
    topics[0]?.noun === 'section',
  );
  const mostCards = Math.max(0, ...topics.map((t) => t.counts.total));
  const place = (at: MapPoint): CSSProperties => ({
    left: at.x - layout.cellWidth / 2,
    top: at.y,
    width: layout.cellWidth,
    height: layout.cellHeight,
  });
  return (
    <div
      ref={ref}
      data-testid="topic-map"
      className="relative w-full"
      style={{ height: layout.height }}
    >
      <Bubble item={centre} radius={CENTRE_RADIUS} style={place(layout.centre)} onOpen={onOpen} />
      <ul aria-label="Topics">
        {topics.map((item, i) => (
          <li key={item.id}>
            <Bubble
              item={item}
              radius={bubbleRadius(item.counts.total, mostCards)}
              style={place(layout.topics[i] ?? layout.centre)}
              onOpen={onOpen}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What each mark of the rings means. */
export function MapLegend() {
  return (
    <ul
      aria-label="What the marks mean"
      className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-[var(--muted)]"
    >
      {TOPIC_STATES.map(({ key, label }) => (
        <li key={key} className="flex items-center gap-1.5">
          <StateMark state={key} />
          {label}
        </li>
      ))}
    </ul>
  );
}

/** Topics as rows, with all four counts of each. */
export function TopicRows({
  label,
  items,
  onOpen,
}: Readonly<{
  label: string;
  items: readonly MapItem[];
  onOpen: (item: MapItem) => void;
}>) {
  return (
    <ul
      aria-label={label}
      className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
    >
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            data-testid={`topic-row-${item.id}`}
            aria-label={describeItem(item)}
            aria-haspopup="dialog"
            onClick={() => onOpen(item)}
            className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-[var(--surface-2)]"
          >
            <span className="min-w-0 flex-1 basis-36 text-sm font-semibold break-words">
              {item.label} <ItemBadge item={item} />
            </span>
            <span className="flex gap-3 text-xs text-[var(--muted)] tabular-nums">
              {TOPIC_STATES.map(({ key, label: name }) => (
                <span key={key} title={name} className="flex items-center gap-1">
                  <StateMark state={key} />
                  <span className="min-w-[2ch]">{item.counts[key]}</span>
                </span>
              ))}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
