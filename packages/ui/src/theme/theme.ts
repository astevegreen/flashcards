/**
 * App colour themes (device-local, never synced, like the card text size).
 *
 * The saved choice lives in `localStorage`; the first paint is handled by
 * `apps/web/public/theme-boot.js`, which reads the small "boot" blob this module writes on every
 * change. Built-in themes are plain CSS (`html[data-theme='…']` in `apps/web/src/styles.css`);
 * a preset or custom theme sets the CSS variables inline on `<html>`. Only `#rrggbb` strings are ever
 * written into CSS: every colour is re-validated on read, import and apply.
 */
export type BuiltinThemeId = 'system' | 'light' | 'dark' | 'paper' | 'midnight';
export type Scheme = 'light' | 'dark';

export const BUILTIN_THEMES: readonly {
  id: BuiltinThemeId;
  name: string;
  hint: string;
  /** Page colour, for the `theme-color` meta; `null` follows the OS. */
  bg: string | null;
  scheme: Scheme | null;
}[] = [
  {
    id: 'system',
    name: 'System',
    hint: 'Follows your device’s light or dark setting',
    bg: null,
    scheme: null,
  },
  { id: 'light', name: 'Light', hint: 'Bright and clean', bg: '#f8fafc', scheme: 'light' },
  { id: 'dark', name: 'Dark', hint: 'Dim slate', bg: '#0b1120', scheme: 'dark' },
  {
    id: 'paper',
    name: 'Paper',
    hint: 'Warm sepia for long reading',
    bg: '#f4ecd8',
    scheme: 'light',
  },
  {
    id: 'midnight',
    name: 'Midnight',
    hint: 'True black for OLED screens',
    bg: '#000000',
    scheme: 'dark',
  },
];

export interface ThemeColors {
  bg: string;
  surface: string;
  fg: string;
  accent: string;
}

export interface CustomTheme {
  id: string;
  name: string;
  colors: ThemeColors;
}

/** Ready-made themes: four colours each, painted the way a custom theme is, so they add no CSS. */
export const PRESET_THEMES: readonly (CustomTheme & { hint: string })[] = [
  {
    id: 'celadon',
    name: 'Celadon',
    hint: 'Pale jade glaze',
    colors: { bg: '#eef4ef', surface: '#fbfdfb', fg: '#1d2b25', accent: '#2f6b57' },
  },
  {
    id: 'sakura',
    name: 'Sakura',
    hint: 'Cherry blossom pink',
    colors: { bg: '#fdf1f4', surface: '#fffafb', fg: '#3a1f29', accent: '#a82a58' },
  },
  {
    id: 'persimmon',
    name: 'Persimmon',
    hint: 'Warm autumn orange',
    colors: { bg: '#fdf3ea', surface: '#fffaf5', fg: '#3a2416', accent: '#a63f0c' },
  },
  {
    id: 'wisteria',
    name: 'Wisteria',
    hint: 'Soft violet',
    colors: { bg: '#f4f1fb', surface: '#fdfcff', fg: '#2a2340', accent: '#6b46c1' },
  },
  {
    id: 'indigo',
    name: 'Indigo',
    hint: 'Deep evening blue',
    colors: { bg: '#141a3a', surface: '#1d2550', fg: '#e8ebfa', accent: '#a5b4fc' },
  },
  {
    id: 'dancheong',
    name: 'Dancheong',
    hint: 'Temple green and red',
    colors: { bg: '#0f2a26', surface: '#173a34', fg: '#f6efe0', accent: '#f59a7e' },
  },
  {
    id: 'plum',
    name: 'Plum',
    hint: 'Dark wine purple',
    colors: { bg: '#2a1030', surface: '#3a1a42', fg: '#fbeaff', accent: '#e0a3f5' },
  },
  {
    id: 'ember',
    name: 'Ember',
    hint: 'Charcoal and amber',
    colors: { bg: '#1c1512', surface: '#29201b', fg: '#f5ebe3', accent: '#f0a35e' },
  },
];

export const THEME_KEY = 'flash:display:theme';
export const CUSTOM_THEMES_KEY = 'flash:display:customThemes';
/** What `theme-boot.js` reads: `{id, scheme, bg, vars?}`; absent for System (theme-boot.js then follows the OS). */
export const THEME_BOOT_KEY = 'flash:display:themeBoot';
export const THEME_FILE_FORMAT = 'flashcards-theme';
export const MAX_CUSTOM_THEMES = 20;
export const MAX_THEME_NAME = 40;
const COLOR_KEYS = ['bg', 'surface', 'fg', 'accent'] as const;
const HEX = /^#[0-9a-f]{6}$/i;

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(c: readonly number[]): string {
  return `#${c
    .map((x) =>
      Math.round(Math.min(255, Math.max(0, x)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** `t` of the way from `a` to `b`. */
function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v + ((y[i] ?? v) - v) * t));
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export const WCAG_AA = 4.5;

export function schemeOf(colors: ThemeColors): Scheme {
  return luminance(colors.bg) < 0.4 ? 'dark' : 'light';
}

/** Contrast problems a theme editor should warn about (empty when fine). */
export function contrastWarnings(c: ThemeColors): string[] {
  const out: string[] = [];
  const text = contrastRatio(c.fg, c.bg);
  if (text < WCAG_AA)
    out.push(`Text on background is ${text.toFixed(1)}:1; aim for at least ${WCAG_AA}:1.`);
  const card = contrastRatio(c.fg, c.surface);
  if (card < WCAG_AA)
    out.push(`Text on surface is ${card.toFixed(1)}:1; aim for at least ${WCAG_AA}:1.`);
  // Links are drawn in the accent. Text on an accent button always passes (`onAccent`).
  const link = Math.min(contrastRatio(c.accent, c.bg), contrastRatio(c.accent, c.surface));
  if (link < WCAG_AA)
    out.push(`Accent links are ${link.toFixed(1)}:1; aim for at least ${WCAG_AA}:1.`);
  return out;
}

/** Text colour for an accent-filled button: white where it is readable, else near-black or black. */
export function onAccent(accent: string): string {
  const readable = ['#ffffff', '#0b1120'].find((c) => contrastRatio(c, accent) >= WCAG_AA);
  return readable ?? '#000000';
}

/** The full token set for a custom theme: the four chosen colours plus derived ones. */
export function deriveVars(c: ThemeColors): Record<string, string> {
  const surface2 = mix(c.surface, c.fg, 0.07);
  // Muted text: as faint as keeps AA against every surface it is drawn on.
  const muted =
    [0.4, 0.3, 0.2, 0.1]
      .map((t) => mix(c.fg, c.bg, t))
      .find((m) => [c.bg, c.surface, surface2].every((s) => contrastRatio(m, s) >= WCAG_AA)) ??
    c.fg;
  const [r, g, b] = rgb(c.accent);
  return {
    '--bg': c.bg,
    '--surface': c.surface,
    '--surface-2': surface2,
    '--fg': c.fg,
    '--muted': muted,
    '--border': mix(c.bg, c.fg, 0.16),
    '--accent': c.accent,
    '--accent-soft': `rgba(${r}, ${g}, ${b}, 0.14)`,
    '--on-accent': onAccent(c.accent),
  };
}

const cleanName = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/\p{C}/gu, '').trim().slice(0, MAX_THEME_NAME) : '';

function parseColors(v: unknown): ThemeColors | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (!COLOR_KEYS.every((k) => isHexColor(o[k]))) return null;
  const pick = (k: (typeof COLOR_KEYS)[number]) => (o[k] as string).toLowerCase();
  return { bg: pick('bg'), surface: pick('surface'), fg: pick('fg'), accent: pick('accent') };
}

function parseTheme(v: unknown, id: string): CustomTheme | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const name = cleanName(o['name']);
  const colors = parseColors(o['colors']);
  return name && colors ? { id, name, colors } : null;
}

export function parseCustomThemes(raw: unknown): CustomTheme[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: CustomTheme[] = [];
  for (const item of list) {
    const id = (item as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !/^c[a-z0-9]{3,20}$/.test(id)) continue;
    if (out.some((t) => t.id === id)) continue;
    const t = parseTheme(item, id);
    if (t) out.push(t);
    if (out.length >= MAX_CUSTOM_THEMES) break;
  }
  return out;
}

export function serializeThemeFile(t: Pick<CustomTheme, 'name' | 'colors'>): string {
  return JSON.stringify(
    { format: THEME_FILE_FORMAT, version: 1, name: t.name, colors: t.colors },
    null,
    2,
  );
}

export type ThemeImport =
  { ok: true; name: string; colors: ThemeColors } | { ok: false; error: string };

/** Validates a theme file's text. Never throws. */
export function parseThemeFile(text: string): ThemeImport {
  if (text.length > 10_000) return { ok: false, error: 'That file is too large to be a theme.' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "That file isn't a valid theme file. Choose a theme file exported from this app.",
    };
  }
  const o = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  if (o['format'] !== THEME_FILE_FORMAT || o['version'] !== 1)
    return { ok: false, error: 'That is not a Flashcards theme file.' };
  const name = cleanName(o['name']);
  const colors = parseColors(o['colors']);
  if (!name) return { ok: false, error: 'The theme has no name.' };
  if (!colors) return { ok: false, error: 'The theme colours must be #rrggbb values.' };
  return { ok: true, name, colors };
}

export function newThemeId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 20);
}

export function readCustomThemes(): CustomTheme[] {
  try {
    return parseCustomThemes(globalThis.localStorage?.getItem(CUSTOM_THEMES_KEY) ?? null);
  } catch {
    return [];
  }
}

export function readThemeId(customs: readonly CustomTheme[] = readCustomThemes()): string {
  try {
    const id = globalThis.localStorage?.getItem(THEME_KEY) ?? 'system';
    if ([...BUILTIN_THEMES, ...PRESET_THEMES, ...customs].some((t) => t.id === id)) return id;
  } catch {
    // Storage blocked: fall through to System.
  }
  return 'system';
}

function put(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
    // Storage blocked (private mode, quota): the theme still applies for this session.
  }
}

export function storeCustomThemes(list: readonly CustomTheme[]): void {
  put(CUSTOM_THEMES_KEY, JSON.stringify(list));
}

const VAR_NAMES = Object.keys(
  deriveVars({ bg: '#000000', surface: '#000000', fg: '#000000', accent: '#000000' }),
);

const systemIsDark = (): boolean =>
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches === true;

/** Paints the theme on `<html>`, keeps the boot blob and the `theme-color` meta in step. */
export function applyTheme(id: string, customs: readonly CustomTheme[] = readCustomThemes()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const v of VAR_NAMES) root.style.removeProperty(v);
  const custom = [...PRESET_THEMES, ...customs].find((t) => t.id === id);
  const builtin = BUILTIN_THEMES.find((t) => t.id === id);
  let bg: string | null = null;
  let scheme: Scheme | null = null;
  let vars: Record<string, string> | undefined;
  if (custom) {
    bg = custom.colors.bg;
    scheme = schemeOf(custom.colors);
    vars = deriveVars(custom.colors);
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    root.dataset['theme'] = 'custom';
  } else if (builtin && builtin.id !== 'system') {
    bg = builtin.bg;
    scheme = builtin.scheme;
    root.dataset['theme'] = builtin.id;
  } else {
    delete root.dataset['theme'];
  }
  root.dataset['scheme'] = scheme ?? (systemIsDark() ? 'dark' : 'light');
  put(
    THEME_BOOT_KEY,
    scheme ? JSON.stringify({ id: custom ? 'custom' : id, scheme, bg, vars }) : null,
  );
  setThemeColorMeta(bg);
}

const DEFAULT_THEME_COLOR = '#0f172a';

function setThemeColorMeta(bg: string | null): void {
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', bg ?? DEFAULT_THEME_COLOR);
}

export function storeTheme(id: string, customs?: readonly CustomTheme[]): void {
  put(THEME_KEY, id);
  applyTheme(id, customs);
}
