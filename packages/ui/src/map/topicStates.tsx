import type { TopicCardState, TopicCounts } from '@flash/core/stats';

/**
 * How the deck map draws the four states of a card. Each has its own shape as well as its own
 * colour, and the colours are the theme's: hollow and dashed (unstudied), half (studied), solid
 * with a check (mastered), notched with "!" (needs work).
 */
export const TOPIC_STATES: readonly { key: TopicCardState; label: string }[] = [
  { key: 'mastered', label: 'Mastered' },
  { key: 'studied', label: 'Studied' },
  { key: 'needsWork', label: 'Needs work' },
  { key: 'unstudied', label: 'Unstudied' },
];

const ARC_STYLE: Record<TopicCardState, { stroke: string; width: number; dash?: string }> = {
  mastered: { stroke: 'var(--accent)', width: 7 },
  studied: { stroke: 'var(--accent)', width: 3 },
  needsWork: { stroke: 'var(--fg)', width: 7, dash: '4 2' },
  unstudied: { stroke: 'var(--muted)', width: 1.5, dash: '3 3' },
};

const RING_WIDTH = 7;
const FULL_TURN = 2 * Math.PI;
/** Space between two arcs, and the least an arc takes so that one card in hundreds still shows. */
const ARC_GAP_PX = 3;
const MIN_ARC_PX = 5;

function arcPath(radius: number, from: number, to: number): string {
  const point = (angle: number) =>
    `${(radius * Math.sin(angle)).toFixed(2)} ${(-radius * Math.cos(angle)).toFixed(2)}`;
  // SVG can't draw a whole circle as one arc, so every arc goes through its middle.
  const half = (to - from) / 2 > Math.PI ? 1 : 0;
  const r = radius.toFixed(2);
  return `M${point(from)}A${r} ${r} 0 ${half} 1 ${point((from + to) / 2)}A${r} ${r} 0 ${half} 1 ${point(to)}`;
}

/** The ring's arcs, clockwise from the top. */
export function ringArcs(
  counts: TopicCounts,
  radius: number,
): { state: TopicCardState; path: string }[] {
  const present = TOPIC_STATES.filter((s) => counts[s.key] > 0);
  if (present.length === 1 && present[0]) {
    return [{ state: present[0].key, path: arcPath(radius, 0, FULL_TURN) }];
  }
  const gap = ARC_GAP_PX / radius;
  const least = MIN_ARC_PX / radius;
  const shared = FULL_TURN - present.length * (gap + least);
  let angle = gap / 2;
  return present.map(({ key }) => {
    const from = angle;
    const to = from + least + shared * (counts[key] / counts.total);
    angle = to + gap;
    return { state: key, path: arcPath(radius, from, to) };
  });
}

export const masteredPercent = (counts: TopicCounts): number =>
  counts.total === 0 ? 0 : Math.floor((counts.mastered / counts.total) * 100);

/** A topic's bubble: the ring split by state, and the mastered share inside. Decorative. */
export function StateRing({
  counts,
  radius,
  tinted = false,
}: Readonly<{
  counts: TopicCounts;
  radius: number;
  /** Fills the bubble with the soft accent colour: the one at the centre. */
  tinted?: boolean;
}>) {
  const size = radius * 2;
  const mid = radius - RING_WIDTH / 2;
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox={`${-radius} ${-radius} ${size} ${size}`}
      className="block"
    >
      <circle r={radius} style={{ fill: tinted ? 'var(--accent-soft)' : 'var(--surface)' }} />
      {ringArcs(counts, mid).map(({ state, path }) => {
        const { stroke, width, dash } = ARC_STYLE[state];
        return (
          <path
            key={state}
            data-state={state}
            d={path}
            fill="none"
            strokeWidth={width}
            strokeDasharray={dash}
            style={{ stroke }}
          />
        );
      })}
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={radius >= 36 ? 15 : 11}
        fontWeight={600}
        style={{ fill: 'var(--fg)' }}
      >
        {masteredPercent(counts)}%
      </text>
    </svg>
  );
}

/** The small mark of one state, beside its name or its count. Decorative. */
export function StateMark({ state }: Readonly<{ state: TopicCardState }>) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="-8 -8 16 16" className="shrink-0">
      {state === 'unstudied' && (
        <circle
          r="6"
          fill="none"
          strokeWidth="1.5"
          strokeDasharray="2.5 2.2"
          style={{ stroke: 'var(--muted)' }}
        />
      )}
      {state === 'studied' && (
        <>
          <circle r="6" fill="none" strokeWidth="1.5" style={{ stroke: 'var(--accent)' }} />
          <path d="M0 -6A6 6 0 0 0 0 6Z" style={{ fill: 'var(--accent)' }} />
        </>
      )}
      {state === 'mastered' && (
        <>
          <circle r="7" style={{ fill: 'var(--accent)' }} />
          <path
            d="M-3 0.2L-0.9 2.4L3.2 -2.2"
            fill="none"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ stroke: 'var(--on-accent)' }}
          />
        </>
      )}
      {state === 'needsWork' && (
        <>
          <circle
            r="6"
            fill="none"
            strokeWidth="2.4"
            strokeDasharray="3.2 1.5"
            style={{ stroke: 'var(--fg)' }}
          />
          <path
            d="M0 -3.4V0.6M0 2.9V3"
            strokeWidth="1.8"
            strokeLinecap="round"
            style={{ stroke: 'var(--fg)' }}
          />
        </>
      )}
    </svg>
  );
}

/** "12 of 40 mastered". */
export const masteredText = (counts: TopicCounts): string =>
  `${counts.mastered} of ${counts.total} mastered`;

/** All four counts in words, for screen readers. */
export const stateCountsText = (counts: TopicCounts): string =>
  TOPIC_STATES.map((s) => `${counts[s.key]} ${s.label.toLowerCase()}`).join(', ');

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;
