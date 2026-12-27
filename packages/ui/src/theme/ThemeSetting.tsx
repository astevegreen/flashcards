import { useEffect, useState } from 'react';
import { useApp } from '../state/AppContext.tsx';
import {
  applyTheme,
  BUILTIN_THEMES,
  contrastWarnings,
  deriveVars,
  MAX_CUSTOM_THEMES,
  MAX_THEME_NAME,
  newThemeId,
  parseThemeFile,
  PRESET_THEMES,
  readCustomThemes,
  readThemeId,
  serializeThemeFile,
  storeCustomThemes,
  storeTheme,
  isHexColor,
  type CustomTheme,
  type ThemeColors,
} from './theme.ts';

const FIELDS = [
  ['bg', 'Background'],
  ['surface', 'Surface'],
  ['fg', 'Text'],
  ['accent', 'Accent'],
] as const;

const START: ThemeColors = { bg: '#f8fafc', surface: '#ffffff', fg: '#0f172a', accent: '#2563eb' };
const BTN =
  'rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--surface-2)]';

interface Draft {
  id: string | null;
  name: string;
  colors: ThemeColors;
}

/** The page and accent colours each built-in paints in styles.css, for its swatch. */
const BUILTIN_SWATCHES = {
  system: ['linear-gradient(135deg, #f8fafc 50%, #0b1120 50%)', '#2563eb'],
  light: ['#f8fafc', '#2563eb'],
  dark: ['#0b1120', '#60a5fa'],
  paper: ['#f4ecd8', '#9a4a12'],
  midnight: ['#000000', '#60a5fa'],
} as const;

const swatchOf = (c: ThemeColors) => [c.bg, c.accent] as const;

function ThemeOption({
  id,
  name,
  hint,
  swatch: [bg, accent],
  selected,
  onChoose,
}: Readonly<{
  id: string;
  name: string;
  hint: string;
  swatch: readonly [string, string];
  selected: boolean;
  onChoose: (id: string) => void;
}>) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-testid={`theme-${id}`}
      onClick={() => onChoose(id)}
      className={`flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm ${
        selected
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold'
          : 'border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-2)]'
      }`}
    >
      <span
        aria-hidden="true"
        style={{ background: bg }}
        className="grid size-6 shrink-0 place-items-center rounded-full border border-[var(--border)]"
      >
        <span style={{ background: accent }} className="size-2.5 rounded-full" />
      </span>
      <span className="min-w-0 break-words">
        {name} <span className="block text-xs font-normal text-[var(--muted)]">{hint}</span>
      </span>
    </button>
  );
}

/**
 * Settings → Theme: built-in and preset themes plus device-local custom ones (export / import as
 * JSON).
 */
export function ThemeSetting() {
  const { platform } = useApp();
  const [customs, setCustoms] = useState<CustomTheme[]>(readCustomThemes);
  const [current, setCurrent] = useState(() => readThemeId(customs));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // A custom theme saved by an older build has no button-text colour: paint and save it again.
  useEffect(() => {
    const { dataset, style } = document.documentElement;
    if (dataset['theme'] === 'custom' && !style.getPropertyValue('--on-accent'))
      applyTheme(readThemeId());
  }, []);

  const choose = (id: string, list: readonly CustomTheme[] = customs) => {
    storeTheme(id, list);
    setCurrent(id);
  };
  const saveCustoms = (list: CustomTheme[]) => {
    storeCustomThemes(list);
    setCustoms(list);
    return list;
  };

  const save = () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      setMessage('Give the theme a name.');
      return;
    }
    const id = draft.id ?? newThemeId();
    const theme: CustomTheme = { id, name, colors: draft.colors };
    const list = saveCustoms(
      draft.id ? customs.map((t) => (t.id === id ? theme : t)) : [...customs, theme],
    );
    choose(id, list);
    setDraft(null);
    setMessage(null);
  };

  const remove = (t: CustomTheme) => {
    const list = saveCustoms(customs.filter((x) => x.id !== t.id));
    if (current === t.id) choose('system', list);
  };

  const exportTheme = async (t: CustomTheme) => {
    const bytes = new TextEncoder().encode(serializeThemeFile(t));
    try {
      await platform.files.downloadFile(
        `theme-${t.name.replace(/[^\w-]+/g, '-')}.json`,
        bytes,
        'application/json',
      );
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const importTheme = async () => {
    setMessage(null);
    try {
      const picked = await platform.files.pickFile({
        accept: '.json,application/json',
        maxBytes: 20_000,
      });
      if (!picked) return;
      if (picked.tooLarge) return setMessage('That file is too large to be a theme.');
      if (customs.length >= MAX_CUSTOM_THEMES)
        return setMessage(`You can keep up to ${MAX_CUSTOM_THEMES} custom themes.`);
      const res = parseThemeFile(new TextDecoder().decode(picked.bytes));
      if (!res.ok) return setMessage(res.error);
      const theme: CustomTheme = { id: newThemeId(), name: res.name, colors: res.colors };
      saveCustoms([...customs, theme]);
      setMessage(`Added “${res.name}”. Pick it from the list to use it.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const warnings = draft ? contrastWarnings(draft.colors) : [];
  const preview = draft ? deriveVars(draft.colors) : {};

  return (
    <div
      data-testid="theme-card"
      className="touch-scope flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
    >
      <div>
        <h3 className="text-sm font-semibold">Theme</h3>
        <p className="text-xs text-[var(--muted)]">
          Colours for this device only. Custom themes are not synced; export one to move it.
        </p>
      </div>

      <div role="radiogroup" aria-label="Theme" className="flex flex-col gap-1.5">
        <div className="grid grid-cols-2 gap-1.5">
          {[
            ...BUILTIN_THEMES.map((t) => ({ ...t, swatch: BUILTIN_SWATCHES[t.id] })),
            ...PRESET_THEMES.map((t) => ({ ...t, swatch: swatchOf(t.colors) })),
          ].map((t) => (
            <ThemeOption
              key={t.id}
              id={t.id}
              name={t.name}
              hint={t.hint}
              swatch={t.swatch}
              selected={current === t.id}
              onChoose={choose}
            />
          ))}
        </div>
        {customs.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2">
            <ThemeOption
              id={t.id}
              name={t.name}
              hint="Custom"
              swatch={swatchOf(t.colors)}
              selected={current === t.id}
              onChoose={choose}
            />
            <button
              type="button"
              className={BTN}
              onClick={() => setDraft({ id: t.id, name: t.name, colors: t.colors })}
            >
              Edit
            </button>
            <button type="button" className={BTN} onClick={() => void exportTheme(t)}>
              Export
            </button>
            <button
              type="button"
              className={`${BTN} text-rose-600 dark:text-rose-400`}
              onClick={() => remove(t)}
            >
              Delete
            </button>
          </div>
        ))}
      </div>

      {!draft && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="theme-new-btn"
            disabled={customs.length >= MAX_CUSTOM_THEMES}
            onClick={() => setDraft({ id: null, name: '', colors: START })}
            className={BTN}
          >
            Create custom theme
          </button>
          <button
            type="button"
            data-testid="theme-import-btn"
            onClick={() => void importTheme()}
            className={BTN}
          >
            Import theme file
          </button>
        </div>
      )}

      {draft && (
        <div
          data-testid="theme-editor"
          className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3"
        >
          <label className="flex flex-col gap-1 text-xs font-medium">
            <span>Name</span>
            <input
              type="text"
              data-testid="theme-name-input"
              maxLength={MAX_THEME_NAME}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm font-normal"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            {FIELDS.map(([key, label]) => (
              <label
                key={key}
                className="flex items-center justify-between gap-2 text-xs font-medium"
              >
                {label}
                <input
                  type="color"
                  aria-label={label}
                  data-testid={`theme-color-${key}`}
                  value={draft.colors[key]}
                  onChange={(e) =>
                    isHexColor(e.target.value) &&
                    setDraft({
                      ...draft,
                      colors: { ...draft.colors, [key]: e.target.value.toLowerCase() },
                    })
                  }
                  className="h-9 w-14 rounded border border-[var(--border)] bg-transparent"
                />
              </label>
            ))}
          </div>
          <div
            data-testid="theme-preview"
            style={preview}
            className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-[var(--fg)]"
          >
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-sm">
              Card surface{' '}
              <span className="block text-xs text-[var(--muted)]">Muted secondary text</span>
            </div>
            <span className="self-start rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--on-accent)]">
              Accent button
            </span>
          </div>
          {warnings.length > 0 && (
            <ul
              role="alert"
              data-testid="theme-contrast-warning"
              className="list-disc rounded-lg border border-amber-500/30 bg-amber-500/10 py-2 pl-6 pr-3 text-xs text-amber-800 dark:text-amber-300"
            >
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="theme-save-btn"
              onClick={save}
              className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)]"
            >
              Save theme
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setMessage(null);
              }}
              className={BTN}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {message && (
        <output data-testid="theme-message" className="block text-xs text-[var(--muted)]">
          {message}
        </output>
      )}
    </div>
  );
}
