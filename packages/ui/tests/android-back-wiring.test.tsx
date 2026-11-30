// @vitest-environment happy-dom
// #162 leftover: the Android Back wiring in FlashcardsApp (the handler registered through
// `platform.onBackButton`, reading the active tab from a ref the layout effect refreshes). Back
// from another tab returns to Study; on Study it falls through (false), so the shell minimizes.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlashcardsApp } from '../src/FlashcardsApp.tsx';
import { createTestPlatform, flush, must, sampleEvents, testMeta } from './helpers/app-harness.tsx';

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(async () => {
  if (root) {
    const r = root;
    await act(async () => r.unmount());
  }
  container?.remove();
  root = undefined;
  container = undefined;
});

function mobileTab(label: string): HTMLButtonElement {
  const nav = must(container?.querySelector('nav[aria-label="Mobile navigation"]'), 'mobile nav');
  const button = [...nav.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
  return must(button, `the ${label} tab`);
}

const activeTab = () =>
  must(
    container?.querySelector('nav[aria-label="Mobile navigation"] button[aria-current="page"]'),
    'the active tab',
  ).textContent;

describe('FlashcardsApp Android Back', () => {
  it('goes from another tab to Study, and falls through on Study', async () => {
    const handlers: (() => boolean)[] = [];
    const unsubscribed = vi.fn();
    const platform = createTestPlatform(undefined, {
      onBackButton: (handler) => {
        handlers.push(handler);
        return unsubscribed;
      },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    const r = createRoot(container);
    root = r;
    await act(async () => {
      r.render(
        <FlashcardsApp
          platform={platform}
          initialMeta={testMeta()}
          initialEvents={sampleEvents()}
        />,
      );
    });
    // The handler module is a lazy import.
    const back = await vi.waitFor(() => must(handlers.at(-1), 'the Back handler'));
    await flush();
    expect(handlers).toHaveLength(1);
    expect(activeTab()).toContain('Study');

    // Study, nothing open: falls through so the shell can minimize.
    expect(back()).toBe(false);
    expect(activeTab()).toContain('Study');

    for (const label of ['Stats', 'Decks']) {
      await act(async () => mobileTab(label).click());
      await flush();
      expect(activeTab()).toContain(label);
      let handled = false;
      await act(async () => {
        handled = back();
      });
      expect(handled).toBe(true);
      expect(activeTab()).toContain('Study');
      // Back on Study again falls through: the ref followed the switch back.
      expect(back()).toBe(false);
    }
    // Tab switches keep the one registration.
    expect(handlers).toHaveLength(1);

    await act(async () => r.unmount());
    root = undefined;
    expect(unsubscribed).toHaveBeenCalledOnce();
  });
});
