// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyTheme,
  contrastRatio,
  contrastWarnings,
  CUSTOM_THEMES_KEY,
  deriveVars,
  parseCustomThemes,
  onAccent,
  parseThemeFile,
  PRESET_THEMES,
  readThemeId,
  serializeThemeFile,
  storeTheme,
  THEME_BOOT_KEY,
  THEME_KEY,
  type CustomTheme,
} from '../src/theme/theme.ts';
import { must } from './helpers/app-harness.tsx';

const COLORS = { bg: '#f4ecd8', surface: '#fbf6e8', fg: '#3b2f1e', accent: '#9a4a12' };
const custom: CustomTheme = { id: 'cabc123', name: 'Mine', colors: COLORS };

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-scheme');
  document.documentElement.removeAttribute('style');
});
afterEach(() => localStorage.clear());

describe('contrast', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
    expect(contrastRatio('#123456', '#123456')).toBe(1);
  });
  it('warns on low text contrast and a pale accent, stays quiet otherwise', () => {
    expect(contrastWarnings(COLORS)).toEqual([]);
    const bad = contrastWarnings({ ...COLORS, fg: '#d8d0bc', accent: '#ffff00' });
    expect(bad).toHaveLength(3);
    expect(bad[0]).toMatch(/Text on background/);
  });
  it('derives a muted colour that keeps AA', () => {
    const v = deriveVars(COLORS);
    expect(contrastRatio(v['--muted'] ?? '#000000', COLORS.bg)).toBeGreaterThanOrEqual(4.5);
    expect(v['--accent-soft']).toBe('rgba(154, 74, 18, 0.14)');
  });
  it('picks button text that is readable on any accent', () => {
    expect(onAccent('#2563eb')).toBe('#ffffff');
    expect(onAccent('#60a5fa')).toBe('#0b1120');
    for (let v = 0; v < 256; v += 1) {
      const grey = `#${v.toString(16).padStart(2, '0').repeat(3)}`;
      expect(contrastRatio(onAccent(grey), grey), grey).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('preset themes', () => {
  it.each(PRESET_THEMES)('$name is readable everywhere', ({ colors }) => {
    expect(contrastWarnings(colors)).toEqual([]);
    const v = deriveVars(colors);
    const surface2 = v['--surface-2'] ?? '';
    expect(contrastRatio(colors.fg, surface2)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--muted'] ?? '', surface2)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v['--on-accent'] ?? '', colors.accent)).toBeGreaterThanOrEqual(4.5);
  });
  it('has unique ids, and restores a picked one', () => {
    const ids = PRESET_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    storeTheme('indigo', []);
    expect(readThemeId([])).toBe('indigo');
    expect(document.documentElement.dataset['scheme']).toBe('dark');
    // theme-boot.js knows a preset only as `custom` plus its variables.
    expect(JSON.parse(localStorage.getItem(THEME_BOOT_KEY) ?? 'null')).toMatchObject({
      id: 'custom',
      vars: { '--accent': '#a5b4fc', '--on-accent': '#0b1120' },
    });
  });
});

describe('theme files', () => {
  it('round-trips', () => {
    expect(parseThemeFile(serializeThemeFile(custom))).toEqual({
      ok: true,
      name: 'Mine',
      colors: COLORS,
    });
  });
  it.each([
    ['not json', '{nope'],
    ['wrong format', JSON.stringify({ format: 'x', version: 1, name: 'a', colors: COLORS })],
    [
      'wrong version',
      JSON.stringify({ format: 'flashcards-theme', version: 2, name: 'a', colors: COLORS }),
    ],
    [
      'no name',
      JSON.stringify({ format: 'flashcards-theme', version: 1, name: '  ', colors: COLORS }),
    ],
    [
      'css injection',
      JSON.stringify({
        format: 'flashcards-theme',
        version: 1,
        name: 'a',
        colors: { ...COLORS, bg: 'red;} body{display:none' },
      }),
    ],
    [
      'url()',
      JSON.stringify({
        format: 'flashcards-theme',
        version: 1,
        name: 'a',
        colors: { ...COLORS, accent: 'url(http://x)' },
      }),
    ],
    [
      'missing colour',
      JSON.stringify({
        format: 'flashcards-theme',
        version: 1,
        name: 'a',
        colors: { bg: '#000000' },
      }),
    ],
    ['array', '[]'],
    ['too large', ' '.repeat(10_001)],
  ])('rejects %s', (_label, text) => {
    expect(parseThemeFile(text).ok).toBe(false);
  });
  it('trims and clips names and lowercases colours', () => {
    const res = parseThemeFile(
      JSON.stringify({
        format: 'flashcards-theme',
        version: 1,
        name: `  ${'x'.repeat(80)}\u0000 `,
        colors: { bg: '#ABCDEF', surface: '#000000', fg: '#ffffff', accent: '#123456' },
      }),
    );
    expect(res.ok && res.name.length).toBe(40);
    expect(res.ok && res.colors.bg).toBe('#abcdef');
  });
});

describe('stored themes', () => {
  it('drops malformed entries, bad ids and duplicates', () => {
    const list = parseCustomThemes([
      custom,
      { ...custom },
      { ...custom, id: 'bad id!' },
      { id: 'cxyz999', name: 'Evil', colors: { ...COLORS, bg: 'red' } },
      'junk',
      null,
    ]);
    expect(list).toEqual([custom]);
    expect(parseCustomThemes('not json')).toEqual([]);
    expect(parseCustomThemes({})).toEqual([]);
  });
  it('falls back to System for an unknown or deleted selection', () => {
    localStorage.setItem(THEME_KEY, 'cgone123');
    expect(readThemeId([])).toBe('system');
    localStorage.setItem(THEME_KEY, 'paper');
    expect(readThemeId([])).toBe('paper');
  });
});

describe('applyTheme', () => {
  const root = document.documentElement;
  it('paints built-ins through attributes only, and System clears them', () => {
    storeTheme('midnight', []);
    expect(root.dataset['theme']).toBe('midnight');
    expect(root.dataset['scheme']).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('midnight');
    expect(JSON.parse(localStorage.getItem(THEME_BOOT_KEY) ?? 'null')).toMatchObject({
      id: 'midnight',
      bg: '#000000',
    });
    storeTheme('system', []);
    expect(root.dataset['theme']).toBeUndefined();
    expect(root.dataset['scheme']).toBe('light');
    expect(localStorage.getItem(THEME_BOOT_KEY)).toBeNull();
  });
  it('sets only colour variables for a custom theme and removes them after', () => {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify([custom]));
    applyTheme('cabc123', [custom]);
    expect(root.dataset['theme']).toBe('custom');
    expect(root.dataset['scheme']).toBe('light');
    expect(root.style.getPropertyValue('--bg')).toBe('#f4ecd8');
    const values = Object.values(deriveVars(COLORS));
    for (const v of values) expect(v).toMatch(/^(#[0-9a-f]{6}|rgba\([\d, .]+\))$/);
    applyTheme('light', []);
    expect(root.style.getPropertyValue('--bg')).toBe('');
  });
  it('updates the theme-color meta and restores the default', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#0f172a">';
    applyTheme('paper', []);
    const meta = must(document.querySelector('meta[name="theme-color"]'));
    expect(meta.getAttribute('content')).toBe('#f4ecd8');
    applyTheme('system', []);
    expect(meta.getAttribute('content')).toBe('#0f172a');
  });
});
