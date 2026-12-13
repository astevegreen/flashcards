// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { choiceAnswerMode } from '../src/study/answerModes/ChoiceMode.tsx';
import { build, MEANINGS, propsFor } from './helpers/choice-fixture.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

const LONG = 'a round fruit with red or green skin that grows on trees in orchards';

describe('a long Choice option (UIA-07)', () => {
  it('can be expanded in place without answering, and short options get no toggle', () => {
    const onEvaluateAndReveal = vi.fn();
    const props = { ...propsFor(build({ ...MEANINGS, n1: LONG })), onEvaluateAndReveal };
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root?.render(createElement('div', null, choiceAnswerMode.render(props))));

    const toggles = host.querySelectorAll<HTMLButtonElement>('[data-testid^="choice-more-"]');
    expect(toggles).toHaveLength(1);
    const toggle = toggles[0] as HTMLButtonElement;
    const n = toggle.dataset.testid?.replace('choice-more-', '');
    const text = host.querySelector(`[data-testid="choice-text-${n}"]`);
    const option = host.querySelector(`[data-testid="choice-option-${n}"]`);

    // The full text is in the DOM for screen readers and the tooltip either way.
    expect(text?.textContent).toBe(LONG);
    expect(option?.getAttribute('title')).toBe(LONG);
    expect(text?.className).toContain('line-clamp-2');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    act(() => toggle.click());
    expect(text?.className).not.toContain('line-clamp-2');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(onEvaluateAndReveal).not.toHaveBeenCalled();

    act(() => toggle.click());
    expect(text?.className).toContain('line-clamp-2');

    // Tapping the option itself still answers in one tap.
    act(() => (option as HTMLButtonElement).click());
    expect(onEvaluateAndReveal).toHaveBeenCalledTimes(1);
  });
});
