import { act } from 'react';
import { expect, vi, type Mock } from 'vitest';
import { createBackButtonHandler, domBackButtonDeps } from '../../src/layout/backButton.ts';
import { byTestId } from './mounted-dom.ts';
import type { Mounted } from './app-harness.tsx';

/**
 * A panel marked with `useBackDismiss`: an Escape from a control inside it leaves it open, and
 * Android Back (which sends Escape to the panel itself) closes it without going to Study.
 */
export async function expectBackClosesOnly(
  m: Mounted,
  panelTestId: string,
  onClose: Mock<() => void>,
): Promise<void> {
  const panel = byTestId(m, panelTestId);
  const inner = panel?.querySelector('button, input, select');
  if (!panel || !inner) throw new Error(`no panel or control for ${panelTestId}`);
  const goToStudy = vi.fn();
  const back = createBackButtonHandler(domBackButtonDeps(() => false, goToStudy));
  await act(async () => {
    inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    expect(back()).toBe(true);
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(goToStudy).not.toHaveBeenCalled();
}
