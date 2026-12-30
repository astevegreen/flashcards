// @vitest-environment happy-dom
// Settings' collapsible sections: defaults, what the device remembers, requests
// from other screens, sync attention, and the reason beside a locked language box.
import { BUILTIN_NOTE_TYPE_IDS, createEventFactory, createHlcState } from '@flash/core';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LanguagesCard } from '../src/components/LanguagesCard.tsx';
import { SettingsScreen } from '../src/screens/SettingsScreen.tsx';
import { requestSettingsSection } from '../src/settings/sectionRequest.ts';
import { SETTINGS_SECTIONS_KEY, useSettingsSections } from '../src/settings/useSettingsSections.ts';
import { useActiveLanguages } from '../src/state/useActiveLanguages.ts';
import { mountWithApp, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click, teardownMounted } from './helpers/mounted-dom.ts';
import { openSections, settingsTestSetup, settle } from './helpers/settings-sections.ts';

const t = settingsTestSetup();

const remembered = (): unknown => JSON.parse(localStorage.getItem(SETTINGS_SECTIONS_KEY) ?? '{}');

async function mountSettings(): Promise<Mounted> {
  t.mounted = await mountWithApp(<SettingsScreen />, {});
  const m = t.mounted;
  await settle(() => expect(byTestId(m, 'settings-toggle-study')).not.toBeNull());
  return m;
}

describe('Settings sections', () => {
  it('renders sections in the requested order: Study -> Appearance -> Languages & audio -> Sync & devices -> Your data -> Advanced -> About & legal', async () => {
    const m = await mountSettings();
    const sectionIds = [...m.container.querySelectorAll('section[id^="settings-"]')].map((el) =>
      el.id.replace('settings-', ''),
    );
    expect(sectionIds).toEqual([
      'study',
      'appearance',
      'languages',
      'sync',
      'data',
      'advanced',
      'about',
    ]);
  });

  it('starts with every section closed, and keeps closed controls mounted', async () => {
    const m = await mountSettings();
    expect(openSections(m)).toEqual([]);
    expect(byTestId(m, 'cloud-sync-card')).not.toBeNull();
    expect(byTestId(m, 'settings-toggle-sync')?.getAttribute('aria-expanded')).toBe('false');
    // About & legal still loads its content only when opened.
    expect(byTestId(m, 'device-id-value')).toBeNull();
  });

  it('focuses the header of a section another screen asks for, and never closes it', async () => {
    const m = await mountSettings();
    for (let i = 0; i < 2; i += 1) {
      await act(async () => requestSettingsSection('data'));
      expect(openSections(m)).toEqual(['data']);
      expect(document.activeElement).toBe(byTestId(m, 'settings-toggle-data'));
    }
  });

  it('remembers what was opened and closed on this device', async () => {
    let m = await mountSettings();
    await click(byTestId(m, 'settings-toggle-study'));
    await click(byTestId(m, 'settings-toggle-data'));
    await click(byTestId(m, 'settings-toggle-data'));
    await click(byTestId(m, 'settings-toggle-appearance'));
    expect(remembered()).toEqual({ study: true, data: false, appearance: true });
    t.mounted = await teardownMounted(t.mounted);
    m = await mountSettings();
    expect(openSections(m)).toEqual(['study', 'appearance']);
  });

  it('ignores unreadable stored choices', async () => {
    localStorage.setItem(SETTINGS_SECTIONS_KEY, 'not json');
    const m = await mountSettings();
    expect(openSections(m)).toEqual([]);
  });

  it('opens the section another screen asked for, before or after Settings mounts', async () => {
    requestSettingsSection('languages');
    const m = await mountSettings();
    expect(openSections(m)).toEqual(['languages']);
    await act(async () => requestSettingsSection('data'));
    expect(openSections(m)).toEqual(['languages', 'data']);
    expect(sessionStorage).toHaveLength(0);
  });

  it('opens Sync for a waiting question without remembering it, and lets it be closed', async () => {
    function Probe({ attention }: Readonly<{ attention: boolean }>) {
      const sections = useSettingsSections(attention);
      return (
        <button type="button" data-testid="t" onClick={() => sections.toggle('sync')}>
          {String(sections.isOpen('sync'))}
        </button>
      );
    }
    t.mounted = await mountWithApp(<Probe attention={false} />, {});
    const m = t.mounted;
    expect(byTestId(m, 't')?.textContent).toBe('false');
    await m.rerender(<Probe attention />);
    expect(byTestId(m, 't')?.textContent).toBe('true');
    expect(remembered()).toEqual({});
    await click(byTestId(m, 't'));
    expect(byTestId(m, 't')?.textContent).toBe('false');
  });

  it('opens Sync for a waiting question without scrolling or taking focus; a request still does', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    function Probe({ attention }: Readonly<{ attention: boolean }>) {
      const sections = useSettingsSections(attention);
      return (
        <section id="settings-sync">
          <button type="button" data-testid="t" onClick={() => sections.jumpTo('sync')}>
            {String(sections.isOpen('sync'))}
          </button>
        </section>
      );
    }
    t.mounted = await mountWithApp(<Probe attention />, {});
    const m = t.mounted;
    expect(byTestId(m, 't')?.textContent).toBe('true');
    expect(scrolled).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(byTestId(m, 't'));
    await click(byTestId(m, 't'));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });
});

const koreanDecks = (count: number) => {
  const factory = createEventFactory('dev-a', 0, createHlcState('dev-a', 1_000));
  return Array.from({ length: count }, (_, i) =>
    factory.create(
      'DeckCreated',
      {
        deck_id: `00000000-0000-4000-8000-00000000000${i}`,
        name: `Korean ${i}`,
        note_type_id: BUILTIN_NOTE_TYPE_IDS.VOCAB_KO,
        language: 'ko',
        created_at: 1_000,
      },
      1_000 + i,
    ),
  );
};

describe('Languages: why a box is locked', () => {
  it('counts the decks of that language', async () => {
    function Probe() {
      return <LanguagesCard active={useActiveLanguages()} />;
    }
    t.mounted = await mountWithApp(<Probe />, { initialEvents: koreanDecks(2) });
    const m = t.mounted;
    await settle(() => expect(m.container.textContent).toContain('has 2 decks'));
    expect(byTestId(m, 'language-toggle-ja')?.getAttribute('aria-disabled')).toBeNull();
  });
});
