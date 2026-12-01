import { describe, expect, it } from 'vitest';
import {
  buildStrokeRibbonPath,
  charToKanjivgHex,
  convertKanjivgSvgToHanziWriter,
  isValidHanziStrokeData,
  sampleSvgPathPoints,
} from '../src/drawing/kanjivg.ts';

describe('charToKanjivgHex', () => {
  it('pads the code point to five lowercase hex digits', () => {
    expect(charToKanjivgHex('食')).toBe('098df');
    expect(charToKanjivgHex('A')).toBe('00041');
  });

  it('uses the whole code point of an astral character', () => {
    expect(charToKanjivgHex('𠀋')).toBe('2000b');
  });

  it('rejects an empty string', () => {
    expect(() => charToKanjivgHex('')).toThrow(/empty character/);
  });
});

describe('sampleSvgPathPoints', () => {
  it('follows absolute and relative straight-line commands', () => {
    expect(sampleSvgPathPoints('M10,20 L30,20 H40 V50 l-5,5 h-5 v-5')).toEqual([
      [10, 20],
      [30, 20],
      [40, 20],
      [40, 50],
      [35, 55],
      [30, 55],
      [30, 50],
    ]);
  });

  it('treats extra pairs after a moveto as linetos (absolute and relative)', () => {
    expect(sampleSvgPathPoints('M0 0 10 0 10 10')).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
    expect(sampleSvgPathPoints('m5 5 10 0 0 10')).toEqual([
      [5, 5],
      [15, 5],
      [15, 15],
    ]);
  });

  it('parses compact numbers: signs, leading dots and exponents', () => {
    expect(sampleSvgPathPoints('M1.5-2.5L.5.5L1e1,2E0')).toEqual([
      [1.5, -2.5],
      [0.5, 0.5],
      [10, 2],
    ]);
  });

  it('samples a cubic Bézier to its end point in curveSteps steps', () => {
    const pts = sampleSvgPathPoints('M0,0 C0,10 10,10 10,0', 4);
    expect(pts).toHaveLength(5);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[4]).toEqual([10, 0]);
    // Midpoint of this symmetric curve: x = 5, y = 0.75 * 10.
    expect(pts[2]?.[0]).toBeCloseTo(5);
    expect(pts[2]?.[1]).toBeCloseTo(7.5);
  });

  it('reads relative cubic control points from the current point', () => {
    const abs = sampleSvgPathPoints('M10,10 C10,20 20,20 20,10', 3);
    const rel = sampleSvgPathPoints('M10,10 c0,10 10,10 10,0', 3);
    expect(rel).toEqual(abs);
  });

  it('reflects the previous cubic control point for S, and not after a line', () => {
    const smooth = sampleSvgPathPoints('M0,0 C0,10 10,10 10,0 S20,-10 20,0', 2);
    const explicit = sampleSvgPathPoints('M0,0 C0,10 10,10 10,0 C10,-10 20,-10 20,0', 2);
    expect(smooth).toEqual(explicit);

    // After a line, the first control point is the current point.
    const afterLine = sampleSvgPathPoints('M0,0 L10,0 S20,10 20,0', 2);
    const sameAsC = sampleSvgPathPoints('M0,0 L10,0 C10,0 20,10 20,0', 2);
    expect(afterLine).toEqual(sameAsC);

    const rel = sampleSvgPathPoints('M0,0 C0,10 10,10 10,0 s10,-10 10,0', 2);
    expect(rel).toEqual(explicit);
  });

  it('samples quadratic curves and reflects their control point for T', () => {
    const q = sampleSvgPathPoints('M0,0 Q5,10 10,0', 2);
    expect(q).toEqual([
      [0, 0],
      [5, 5],
      [10, 0],
    ]);
    expect(sampleSvgPathPoints('M0,0 q5,10 10,0', 2)).toEqual(q);

    const smooth = sampleSvgPathPoints('M0,0 Q5,10 10,0 T20,0', 2);
    const explicit = sampleSvgPathPoints('M0,0 Q5,10 10,0 Q15,-10 20,0', 2);
    expect(smooth).toEqual(explicit);
    expect(sampleSvgPathPoints('M0,0 Q5,10 10,0 t10,0', 2)).toEqual(explicit);

    // T with no quadratic before it uses the current point as its control: it stays on the
    // straight line to its end point (sampled unevenly, as the curve's parameter is).
    expect(sampleSvgPathPoints('M0,0 T10,0', 2)).toEqual([
      [0, 0],
      [2.5, 0],
      [10, 0],
    ]);
  });

  it('closes back to the subpath start on Z', () => {
    expect(sampleSvgPathPoints('M0,0 L10,0 L10,10 Z')).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 0],
    ]);
    expect(sampleSvgPathPoints('m2,2 l3,0 z')).toEqual([
      [2, 2],
      [5, 2],
      [2, 2],
    ]);
  });

  it('drops points closer than 0.05 to the previous one', () => {
    expect(sampleSvgPathPoints('M0,0 L0.01,0.01 L1,1')).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });

  it('skips numbers before any command and the parameters of unknown commands', () => {
    expect(sampleSvgPathPoints('5 5 M1,1 A 3 3 0 0 1 9 9 L2,2')).toEqual([
      [1, 1],
      [2, 2],
    ]);
    expect(sampleSvgPathPoints('')).toEqual([]);
  });
});

describe('buildStrokeRibbonPath', () => {
  it('returns nothing for fewer than two points', () => {
    expect(buildStrokeRibbonPath([])).toBe('');
    expect(buildStrokeRibbonPath([[1, 1]])).toBe('');
  });

  it('offsets a horizontal centerline by halfWidth on both sides into a closed ring', () => {
    expect(
      buildStrokeRibbonPath(
        [
          [0, 0],
          [10, 0],
        ],
        2,
      ),
    ).toBe('M 0 2 L 10 2 L 10 -2 L 0 -2 Z');
  });

  it('survives repeated points (zero-length tangent)', () => {
    expect(
      buildStrokeRibbonPath(
        [
          [5, 5],
          [5, 5],
        ],
        3,
      ),
    ).toBe('M 5 5 L 5 5 L 5 5 L 5 5 Z');
  });
});

describe('convertKanjivgSvgToHanziWriter', () => {
  it('scales 109-unit KanjiVG paths to the flipped 1024 Hanzi Writer frame', () => {
    const svg = '<svg><path d="M0,0 L109,0"/><path d="M0,109 L109,109"/></svg>';
    const data = convertKanjivgSvgToHanziWriter(svg);
    expect(data.medians).toEqual([
      [
        [0, 900],
        [1024, 900],
      ],
      [
        [0, -124],
        [1024, -124],
      ],
    ]);
    expect(data.strokes).toHaveLength(2);
    expect(data.strokes[0]).toMatch(/^M .* Z$/);
    expect(isValidHanziStrokeData(data)).toBe(true);
  });

  it('reads only the StrokePaths group when there is one, and skips degenerate paths', () => {
    const svg = [
      '<svg>',
      '<g id="kvg:StrokePaths_04e00" style="fill:none">',
      '<path id="kvg:04e00-s1" d="M10,54 L99,54"/>',
      '<path id="kvg:04e00-s2" d="M50,50"/>',
      '</g>',
      '<g id="kvg:StrokeNumbers_04e00"><path d="M0,0 L5,5"/></g>',
      '</svg>',
    ].join('');
    const data = convertKanjivgSvgToHanziWriter(svg);
    expect(data.medians).toHaveLength(1);
    expect(data.medians[0]?.[0]).toEqual([94, 393]);
  });

  it('returns no strokes for an SVG without paths', () => {
    expect(convertKanjivgSvgToHanziWriter('<svg></svg>')).toEqual({ strokes: [], medians: [] });
  });
});

describe('isValidHanziStrokeData', () => {
  const median = [
    [0, 0],
    [1, 1],
  ];

  it('accepts matching non-empty strokes and medians', () => {
    expect(isValidHanziStrokeData({ strokes: ['M 0 0 Z'], medians: [median] })).toBe(true);
  });

  it.each([
    ['null', null],
    ['a string', 'strokes'],
    ['missing medians', { strokes: ['M'] }],
    ['no strokes', { strokes: [], medians: [] }],
    ['mismatched lengths', { strokes: ['M', 'M'], medians: [median] }],
    ['an empty stroke', { strokes: [''], medians: [median] }],
    ['a non-string stroke', { strokes: [1], medians: [median] }],
    ['a one-point median', { strokes: ['M'], medians: [[[0, 0]]] }],
    ['a non-array median', { strokes: ['M'], medians: ['0,0'] }],
    ['a short point', { strokes: ['M'], medians: [[[0], [1, 1]]] }],
    [
      'a non-numeric point',
      {
        strokes: ['M'],
        medians: [
          [
            ['0', 0],
            [1, 1],
          ],
        ],
      },
    ],
  ])('rejects %s', (_label, raw) => {
    expect(isValidHanziStrokeData(raw)).toBe(false);
  });
});
