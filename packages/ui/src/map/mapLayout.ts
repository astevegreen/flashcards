/**
 * Where the deck map puts its bubbles. The map is a honeycomb: an odd number of columns, every
 * other one moved down half a cell, the centre bubble in the middle column. Each bubble has a whole
 * cell for itself and its label, so labels can't overlap however many topics there are.
 *
 * Topics take the cells nearest the centre first. Only a cell and a half goes above the centre, so
 * the deck stays on the first screen of a phone and a long map grows downwards.
 */

/** Height kept for the bubble in every cell; the label starts below it. */
export const BUBBLE_ZONE = 80;
export const CENTRE_RADIUS = 40;
const MIN_RADIUS = 21;
const MAX_RADIUS = 34;

const MIN_CELL_WIDTH = 84;
const MAX_CELL_WIDTH = 160;
/** From this width "120 of 400 mastered" fits on one line; below it the label gets one more. */
const ONE_LINE_COUNTS_WIDTH = 116;
const LABEL_HEIGHT = { narrow: 74, wide: 60 };
const CELL_GAP = 8;
const CELLS_ABOVE = 1.5;

export interface MapPoint {
  /** The middle of the cell. */
  x: number;
  /** The top of the cell. */
  y: number;
}

export interface MapLayout {
  cellWidth: number;
  cellHeight: number;
  height: number;
  centre: MapPoint;
  /** One cell per topic, in the order given. */
  topics: MapPoint[];
}

function columnCount(width: number, textScale: number): number {
  const fits = (columns: number, cell: number) => width >= columns * cell * textScale;
  if (fits(5, ONE_LINE_COUNTS_WIDTH)) return 5;
  return fits(3, MIN_CELL_WIDTH) ? 3 : 1;
}

/**
 * `width` in CSS px; `textScale` is the reader's text size against the usual 16 px. `inOrder` gives
 * the same cells from the top down, left to right, for topics that follow one another.
 */
export function layoutMap(count: number, width: number, textScale = 1, inOrder = false): MapLayout {
  const columns = columnCount(width, textScale);
  const cellWidth = Math.min(width / columns, MAX_CELL_WIDTH * textScale);
  const label =
    cellWidth < ONE_LINE_COUNTS_WIDTH * textScale ? LABEL_HEIGHT.narrow : LABEL_HEIGHT.wide;
  const cellHeight = BUBBLE_ZONE + label * textScale + CELL_GAP;

  const side = (columns - 1) / 2;
  const above = columns === 1 ? 0 : CELLS_ABOVE;
  const cells: { column: number; row: number; distance: number }[] = [];
  for (let column = -side; column <= side; column += 1) {
    const shift = column % 2 === 0 ? 0 : 0.5;
    for (let row = shift - Math.ceil(above); row <= count + 1; row += 1) {
      if (row < -above || (column === 0 && row === 0)) continue;
      cells.push({ column, row, distance: Math.hypot(column * cellWidth, row * cellHeight) });
    }
  }
  // Equally near cells go in opposite pairs, so a few topics still sit around the centre.
  const pair = (c: { column: number; row: number }) => (c.column * c.row < 0 ? 0 : 1);
  cells.sort(
    (a, b) => a.distance - b.distance || pair(a) - pair(b) || a.row - b.row || a.column - b.column,
  );
  const used = cells.slice(0, count);
  if (inOrder) used.sort((a, b) => a.row - b.row || a.column - b.column);

  const top = Math.min(0, ...used.map((c) => c.row));
  const bottom = Math.max(0, ...used.map((c) => c.row));
  const at = (column: number, row: number): MapPoint => ({
    x: width / 2 + column * cellWidth,
    y: (row - top) * cellHeight,
  });
  return {
    cellWidth,
    cellHeight,
    height: (bottom - top + 1) * cellHeight,
    centre: at(0, 0),
    topics: used.map((c) => at(c.column, c.row)),
  };
}

/** A bubble's radius: its area grows with its cards, down to a size that still shows its ring. */
export function bubbleRadius(cards: number, mostCards: number): number {
  const share = mostCards > 0 ? Math.min(1, cards / mostCards) : 0;
  return MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * Math.sqrt(share);
}
