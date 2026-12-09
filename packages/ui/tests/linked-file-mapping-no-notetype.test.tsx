// @vitest-environment happy-dom
// The linking step with no note type to offer (none of the guess, the deck's own or the Korean
// vocab preset exists): "Link this file" still shows in the top row beside the cancel button,
// disabled, with the reason beside it, and no column mapping is shown.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LinkedFileMapping from '../src/sources/LinkedFileMapping.tsx';
import { must } from './helpers/app-harness.tsx';

vi.mock('../src/state/AppContext.tsx', () => ({
  useApp: () => ({ state: { noteTypes: new Map() } }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

describe('LinkedFileMapping with no note type', () => {
  it('shows a disabled Link this file at the top with the reason beside it', () => {
    host = document.createElement('div');
    document.body.append(host);
    const onLink = vi.fn();
    const onCancel = vi.fn();
    root = createRoot(host);
    act(() =>
      root?.render(
        <LinkedFileMapping
          fileName="words.csv"
          grid={[
            ['word', 'meaning'],
            ['나무', 'tree'],
          ]}
          existingDeck={undefined}
          busy={false}
          testIdPrefix="test"
          onLink={onLink}
          onCancel={onCancel}
          cancelLabel="Skip"
        />,
      ),
    );

    const actions = must(host.querySelector('[data-testid="test-link-actions"]'), 'the top row');
    const link = must(
      host.querySelector<HTMLButtonElement>('[data-testid="test-link-confirm-btn"]'),
      'Link this file',
    );
    expect(actions.contains(link)).toBe(true);
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Link this file',
      'Skip',
    ]);
    expect(link.disabled).toBe(true);
    const guard = must(host.querySelector('[data-testid="test-link-guard"]'), 'the guard');
    expect(actions.contains(guard)).toBe(true);
    expect(guard.textContent).toBe('Choose a note type for the new deck.');
    expect(host.querySelector('[data-testid="bring-mapping"]')).toBeNull();

    act(() => link.click());
    expect(onLink).not.toHaveBeenCalled();
  });
});
