// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsScreen } from '../src/screens/SettingsScreen.tsx';
import {
  createTestPlatform,
  createMemoryStorage,
  flush,
  mountWithApp,
  must,
  typeInto,
  type Mounted,
} from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';

let mounted: Mounted | undefined;
beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-scheme');
});
afterEach(async () => {
  mounted = await teardownMounted(mounted);
  localStorage.clear();
});

const settle = <T,>(assertion: () => T) =>
  vi.waitFor(
    async () => {
      await flush(1);
      return assertion();
    },
    { timeout: 4_000, interval: 20 },
  );

describe('Settings › About & legal', () => {
  it('is last, collapsed by default, and expands to the promise, device ID and licences', async () => {
    mounted = await mountWithApp(<SettingsScreen />, {});
    const m = mounted;
    await settle(() => expect(byTestId(m, 'about-legal-toggle')).not.toBeNull());
    const section = must(m.container.querySelector('section'));
    expect(section.lastElementChild?.getAttribute('data-testid')).toBe('about-legal');
    const toggle = must(byTestId(m, 'about-legal-toggle'));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    for (const id of [
      'unlock-sunset-card',
      'sunset-promise',
      'device-id-value',
      'about-licenses-card',
    ])
      expect(byTestId(m, id), id).toBeNull();
    expect(m.container.textContent).not.toContain('Reset Local Device Data');

    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await settle(() => {
      for (const id of [
        'unlock-sunset-card',
        'sunset-promise',
        'device-id-value',
        'about-licenses-card',
      ])
        expect(byTestId(m, id), id).not.toBeNull();
    });
    expect(m.container.textContent).toContain('Reset Local Device Data');
    expect(byTestId(m, 'unlock-sunset-card')?.textContent).not.toContain('Sunset Promise');
    await click(toggle);
    expect(byTestId(m, 'device-id-value')).toBeNull();
  });
});

describe('Settings › Theme', () => {
  it('picks a built-in theme and stores it', async () => {
    mounted = await mountWithApp(<SettingsScreen />, {});
    const m = mounted;
    await settle(() => expect(byTestId(m, 'theme-card')).not.toBeNull());
    expect(byTestId(m, 'theme-system')?.getAttribute('aria-checked')).toBe('true');
    await click(byTestId(m, 'theme-paper'));
    expect(document.documentElement.dataset['theme']).toBe('paper');
    expect(localStorage.getItem('flash:display:theme')).toBe('paper');
    expect(byTestId(m, 'theme-paper')?.getAttribute('aria-checked')).toBe('true');
    await click(byTestId(m, 'theme-system'));
    expect(document.documentElement.dataset['theme']).toBeUndefined();
  });

  it('keeps a session-only preset on reopening, and repaints a theme from an older build', async () => {
    const { dataset, style } = document.documentElement;
    const open = async () => {
      mounted = await teardownMounted(mounted);
      mounted = await mountWithApp(<SettingsScreen />, {});
      const m = mounted;
      await settle(() => expect(byTestId(m, 'theme-card')).not.toBeNull());
      return m;
    };
    await click(byTestId(await open(), 'theme-indigo'));
    expect(dataset['theme']).toBe('custom');
    // Storage that never took the choice (blocked or full).
    localStorage.removeItem('flash:display:theme');
    await open();
    expect(style.getPropertyValue('--accent')).toBe('#a5b4fc');
    // An older build's boot blob painted the theme without a button-text colour.
    localStorage.setItem('flash:display:theme', 'indigo');
    style.removeProperty('--on-accent');
    await open();
    expect(style.getPropertyValue('--on-accent')).toBe('#0b1120');
  });

  it('creates a custom theme with a contrast warning, then exports and deletes it', async () => {
    const downloads: string[] = [];
    const platform = createTestPlatform(createMemoryStorage(), {
      files: {
        downloadFile: async (name: string, bytes: Uint8Array) => {
          downloads.push(`${name}:${new TextDecoder().decode(bytes)}`);
        },
      } as never,
    });
    mounted = await mountWithApp(<SettingsScreen />, { platform });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'theme-new-btn')).not.toBeNull());
    await click(byTestId(m, 'theme-new-btn'));
    expect(byTestId(m, 'theme-contrast-warning')).toBeNull();
    await typeInto(must(byTestId<HTMLInputElement>(m, 'theme-name-input')), 'Dusk');
    // Pale text on a pale background.
    await typeInto(must(byTestId<HTMLInputElement>(m, 'theme-color-fg')), '#eeeeee');
    expect(byTestId(m, 'theme-contrast-warning')?.textContent).toContain('Text on background');
    await click(byTestId(m, 'theme-save-btn'));
    const stored = JSON.parse(localStorage.getItem('flash:display:customThemes') ?? 'null');
    expect(stored).toHaveLength(1);
    expect(document.documentElement.dataset['theme']).toBe('custom');
    const exportBtn = [...m.container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Export',
    );
    await click(exportBtn ?? null);
    expect(downloads[0]).toContain('"format": "flashcards-theme"');
    const del = [...m.container.querySelectorAll('button')].find((b) => b.textContent === 'Delete');
    await click(del ?? null);
    expect(JSON.parse(localStorage.getItem('flash:display:customThemes') ?? 'null')).toEqual([]);
    expect(document.documentElement.dataset['theme']).toBeUndefined();
  });

  it('rejects a malformed import and never stores it', async () => {
    const platform = createTestPlatform(createMemoryStorage(), {
      files: {
        pickFile: async () => ({
          name: 't.json',
          bytes: new TextEncoder().encode(
            JSON.stringify({
              format: 'flashcards-theme',
              version: 1,
              name: 'x',
              colors: { bg: 'red', surface: '#000000', fg: '#ffffff', accent: '#123456' },
            }),
          ),
        }),
      } as never,
    });
    mounted = await mountWithApp(<SettingsScreen />, { platform });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'theme-import-btn')).not.toBeNull());
    await click(byTestId(m, 'theme-import-btn'));
    await settle(() => expect(byTestId(m, 'theme-message')?.textContent).toContain('#rrggbb'));
    expect(localStorage.getItem('flash:display:customThemes')).toBeNull();
  });
});

describe('Settings › Theme import', () => {
  it('adds a valid theme without switching to it', async () => {
    const colors = { bg: '#101820', surface: '#1b2733', fg: '#f2f6fa', accent: '#8ab4ff' };
    const platform = createTestPlatform(createMemoryStorage(), {
      files: {
        pickFile: async () => ({
          name: 't.json',
          bytes: new TextEncoder().encode(
            JSON.stringify({ format: 'flashcards-theme', version: 1, name: 'Ink', colors }),
          ),
        }),
      } as never,
    });
    mounted = await mountWithApp(<SettingsScreen />, { platform });
    const m = mounted;
    await settle(() => expect(byTestId(m, 'theme-import-btn')).not.toBeNull());
    await click(byTestId(m, 'theme-import-btn'));
    await settle(() => expect(byTestId(m, 'theme-message')?.textContent).toContain('Added'));
    expect(JSON.parse(localStorage.getItem('flash:display:customThemes') ?? '[]')).toHaveLength(1);
    expect(document.documentElement.dataset['theme']).toBeUndefined();
  });
});
