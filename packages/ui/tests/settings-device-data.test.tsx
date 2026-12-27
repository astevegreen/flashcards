// @vitest-environment happy-dom
// Settings › About & legal › Device & Data: the sample decks button says what it added, right
// beside itself, and its Undo takes away only that.
import { SAMPLE_DECKS, sampleDeckId } from '@flash/core/samples';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { SettingsScreen } from '../src/screens/SettingsScreen.tsx';
import { SampleDecksRow } from '../src/settings/SampleDecksRow.tsx';
import { mountWithApp, must, sampleEvents, type Mounted } from './helpers/app-harness.tsx';
import { byTestId, click } from './helpers/mounted-dom.ts';
import { settingsTestSetup, settle } from './helpers/settings-sections.ts';

const t = settingsTestSetup();
const ALL = SAMPLE_DECKS.map((d) => sampleDeckId(d.slug));

const message = (m: Mounted) => byTestId(m, 'sample-decks-message')?.textContent;
const shownDecks = (m: Mounted) =>
  [...m.app().state.decks.values()].filter((d) => !d.archived).map((d) => d.id);

async function load(m: Mounted, expected: string): Promise<void> {
  await click(must(byTestId(m, 'sample-decks-row')).querySelector('button'));
  await settle(() => expect(message(m)).toBe(expected));
}

describe('Your data', () => {
  it('calls the date the last backup file saved, apart from the backups kept here', async () => {
    t.mounted = await mountWithApp(<SettingsScreen />);
    const m = t.mounted;
    await settle(() => expect(byTestId(m, 'settings-toggle-data')).not.toBeNull());
    await click(byTestId(m, 'settings-toggle-data'));
    await settle(() =>
      expect(byTestId(m, 'backups-card')?.textContent).toContain('Last backup file saved: Never'),
    );
  });
});

describe('Reset Local Device Data', () => {
  it('says beside the button what goes, what may stay, and that it asks first', async () => {
    t.mounted = await mountWithApp(<SettingsScreen />);
    const m = t.mounted;
    await settle(() => expect(byTestId(m, 'about-legal-toggle')).not.toBeNull());
    await click(byTestId(m, 'about-legal-toggle'));
    const help = await settle(() => must(byTestId(m, 'reset-device-help')));
    expect(help.textContent).toBe(
      'Erases all cards, reviews and settings on this device. We ask you to confirm first. Automatic backups kept on this device may stay.',
    );
    const reset = m.container.querySelector('[aria-describedby="reset-device-help"]');
    expect(reset?.textContent).toBe('Reset Local Device Data');
  });
});

describe('Load Sample Decks', () => {
  it('says how many decks it added, and Undo removes them; loading again brings them back', async () => {
    t.mounted = await mountWithApp(<SampleDecksRow />);
    const m = t.mounted;
    await load(m, 'Added 5 sample decks.');
    expect(new Set(shownDecks(m))).toEqual(new Set(ALL));
    await click(byTestId(m, 'sample-decks-undo'));
    expect(message(m)).toBe('Removed 5 sample decks again.');
    expect(m.app().state.decks.size).toBe(0);
    expect([...m.app().state.courses.values()].every((c) => c.archived)).toBe(true);
    expect(byTestId(m, 'sample-decks-undo')).toBeNull();

    await load(m, 'Added 5 sample decks.');
    expect(shownDecks(m)).toHaveLength(5);
    expect(m.app().state.cards.size).toBeGreaterThan(0);
  });

  it('adds nothing over decks already there, and offers no Undo', async () => {
    t.mounted = await mountWithApp(<SampleDecksRow />, { initialEvents: sampleEvents() });
    const m = t.mounted;
    const id = must(ALL[0]);
    await act(async () => m.app().updateDeckSettings(id, { name: 'My name for it' }));
    await load(m, 'You already have all 5 sample decks, so nothing was added.');
    expect(m.app().state.decks.get(id)?.name).toBe('My name for it');
    expect(byTestId(m, 'sample-decks-undo')).toBeNull();
  });

  it('counts an archived sample deck as added, and Undo archives only that one again', async () => {
    t.mounted = await mountWithApp(<SampleDecksRow />, { initialEvents: sampleEvents() });
    const m = t.mounted;
    const id = must(ALL[0]);
    await act(async () => m.app().updateDeckSettings(id, { archived: true }));
    await load(m, 'Added 1 sample deck. You already had 4.');
    expect(shownDecks(m)).toHaveLength(5);
    await click(byTestId(m, 'sample-decks-undo'));
    expect(shownDecks(m)).toHaveLength(4);
    expect(m.app().state.decks.get(id)?.archived).toBe(true);
  });
});
