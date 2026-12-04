// @vitest-environment happy-dom
// First-run onboarding: a language with exactly one starter deck adds it on the language tap (no
// second step); a language with several decks still asks which one. No "Step N of 2" counter.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FirstRunOnboarding } from '../src/onboarding/FirstRunOnboarding.tsx';
import type { OnboardingDeckInfo } from '../src/onboarding/starterDecks.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const deck = (slug: string, language: string): OnboardingDeckInfo => ({
  slug,
  name: `Deck ${slug}`,
  language,
  noteCount: 3,
});

// Korean has one deck; Japanese has two.
const DECKS = [deck('ko-a', 'ko'), deck('ja-a', 'ja'), deck('ja-b', 'ja')];

let root: Root | undefined;
let host: HTMLElement | undefined;

async function mount(props: {
  busy?: boolean;
  error?: string;
}): Promise<{ onPickDeck: ReturnType<typeof vi.fn>; onSkip: ReturnType<typeof vi.fn> }> {
  const onPickDeck = vi.fn();
  const onSkip = vi.fn();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(createElement(FirstRunOnboarding, { decks: DECKS, onPickDeck, onSkip, ...props }));
  });
  return { onPickDeck, onSkip };
}

const byId = (id: string) => host?.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
const click = (el: Element | null | undefined) =>
  act(async () => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

describe('first-run onboarding with one starter deck', () => {
  it('adds the only deck when its language is tapped, and shows no second step', async () => {
    const { onPickDeck } = await mount({});
    await click(byId('onboarding-language-ko'));
    expect(onPickDeck).toHaveBeenCalledTimes(1);
    expect(onPickDeck).toHaveBeenCalledWith(DECKS[0]);
    expect(host?.textContent).toContain('What are you learning?');
    expect(host?.textContent).not.toContain('Pick a starter deck');
  });

  it('asks which deck when a language has several, and adds the one tapped', async () => {
    const { onPickDeck } = await mount({});
    await click(byId('onboarding-language-ja'));
    expect(onPickDeck).not.toHaveBeenCalled();
    expect(host?.textContent).toContain('Pick a starter deck');
    expect(byId('onboarding-deck-ja-a')).toBeTruthy();
    expect(byId('onboarding-deck-ja-b')).toBeTruthy();
    await click(byId('onboarding-deck-ja-b'));
    expect(onPickDeck).toHaveBeenCalledWith(DECKS[2]);
  });

  it('has no "Step N of 2" counter on either step', async () => {
    await mount({});
    expect(host?.textContent).not.toMatch(/Step \d of/);
    await click(byId('onboarding-language-ja'));
    expect(host?.textContent).not.toMatch(/Step \d of/);
  });

  it('while a deck loads: languages and step-2 Back are disabled, Skip is not', async () => {
    const { onSkip } = await mount({ busy: true });
    expect(byId('onboarding-language-ko')?.disabled).toBe(true);
    expect(byId('onboarding-language-ja')?.disabled).toBe(true);
    await click(byId('onboarding-skip'));
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('keeps Back disabled and the decks locked on step 2 while busy', async () => {
    await act(async () => root?.unmount());
    host?.remove();
    const onPickDeck = vi.fn();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const render = (busy: boolean) =>
      act(async () => {
        root?.render(
          createElement(FirstRunOnboarding, { decks: DECKS, onPickDeck, onSkip: vi.fn(), busy }),
        );
      });
    await render(false);
    await click(byId('onboarding-language-ja'));
    await render(true);
    expect(byId('onboarding-deck-ja-a')?.disabled).toBe(true);
    const back = [...(host?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Back',
    );
    expect(back?.disabled).toBe(true);
  });

  it('shows a failed add on the language list, where a one-deck tap stays', async () => {
    await mount({ error: 'Could not load that deck.' });
    expect(byId('onboarding-error')?.textContent).toBe('Could not load that deck.');
    expect(byId('onboarding-language-ko')?.disabled).toBe(false);
  });
});
