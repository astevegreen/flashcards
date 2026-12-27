// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopUpdate } from '@flash/platform-tauri/updater';
import { checkDesktopUpdate, checkWebUpdate, workerActivated } from '../src/app-update.ts';

const updater = vi.hoisted(() => ({
  desktopUpdaterEnabled: vi.fn<() => Promise<boolean>>(),
  checkForDesktopUpdate: vi.fn<() => Promise<DesktopUpdate | null>>(),
}));
vi.mock('@flash/platform-tauri/updater', () => updater);

const banner = vi.hoisted(() => ({ showUpdateBanner: vi.fn() }));
vi.mock('../src/desktop-update.tsx', () => banner);

const page = (js: string, css = '/assets/a.css') =>
  `<html><head><script type="module" crossorigin src="${js}"></script><link rel="stylesheet" crossorigin href="${css}"></head><body></body></html>`;

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = 'installing';
  become(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

const saved = () => Promise.resolve();
const serve = (html: string, status = 200) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(html, { status }))),
  );
const registerWorker = (registration: unknown) =>
  vi.stubGlobal('navigator', {
    serviceWorker: { getRegistration: () => Promise.resolve(registration) },
  });

beforeEach(() => {
  vi.clearAllMocks();
  document.head.innerHTML =
    '<script type="module" src="/assets/one.js"></script><link rel="stylesheet" href="/assets/a.css">' +
    // Styles of lazy chunks join the open page later, and are not in the served one.
    '<link rel="stylesheet" href="/assets/lazy.css">';
  registerWorker(undefined);
});
afterEach(() => {
  document.head.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('checkWebUpdate', () => {
  it('is current when the served page names the running build', async () => {
    serve(page('/assets/one.js'));
    expect(await checkWebUpdate(saved)).toEqual({ kind: 'current' });
  });

  it('waits for the new version to install, then offers it', async () => {
    const worker = new FakeWorker();
    const update = vi.fn(() => Promise.resolve());
    registerWorker({ update, installing: worker, waiting: null });
    serve(page('/assets/two.js'));
    const check = checkWebUpdate(saved);
    await vi.waitFor(() => expect(update).toHaveBeenCalled());
    expect(fetch).not.toHaveBeenCalled();
    worker.become('activated');
    expect((await check).kind).toBe('ready');
  });

  it('restarts only once every write is saved, and never drops one that failed', async () => {
    serve(page('/assets/two.js'));
    const whenSaved = vi.fn<() => Promise<void>>();
    const result = await checkWebUpdate(whenSaved);
    if (result.kind !== 'ready') throw new Error(`Expected ready, got ${result.kind}`);
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    whenSaved.mockRejectedValueOnce(new Error('disk full'));
    await expect(result.restart()).rejects.toThrow('disk full');
    expect(reload).not.toHaveBeenCalled();
    let finishSaving!: () => void;
    whenSaved.mockReturnValueOnce(new Promise((resolve) => (finishSaving = resolve)));
    const restarting = result.restart();
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled();
    finishSaving();
    await restarting;
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('notices a version the service worker already fetched in the background', async () => {
    const update = vi.fn(() => Promise.resolve());
    registerWorker({ update, installing: null, waiting: null });
    serve(page('/assets/one.js', '/assets/b.css'));
    expect((await checkWebUpdate(saved)).kind).toBe('ready');
  });

  it('rejects when offline or the server fails, rather than claiming to be current', async () => {
    registerWorker({ update: () => Promise.reject(new TypeError('offline')) });
    await expect(checkWebUpdate(saved)).rejects.toThrow('offline');
    registerWorker(undefined);
    serve('', 503);
    await expect(checkWebUpdate(saved)).rejects.toThrow('503');
  });
});

describe('workerActivated', () => {
  it('rejects when the install fails or never ends', async () => {
    const failing = new FakeWorker();
    const failed = workerActivated(failing);
    failing.become('redundant');
    await expect(failed).rejects.toThrow('failed');
    await expect(workerActivated(new FakeWorker(), 1)).rejects.toThrow('timed out');
  });
});

describe('checkDesktopUpdate', () => {
  it('leaves a store or development copy to whatever installed it', async () => {
    updater.desktopUpdaterEnabled.mockResolvedValue(false);
    expect(await checkDesktopUpdate(saved)).toEqual({ kind: 'managed' });
    expect(updater.checkForDesktopUpdate).not.toHaveBeenCalled();
  });

  it('shows the install banner only when there is a newer version', async () => {
    updater.desktopUpdaterEnabled.mockResolvedValue(true);
    updater.checkForDesktopUpdate.mockResolvedValue(null);
    expect(await checkDesktopUpdate(saved)).toEqual({ kind: 'current' });
    const update: DesktopUpdate = { version: '0.2.0', install: () => Promise.resolve() };
    updater.checkForDesktopUpdate.mockResolvedValue(update);
    expect(await checkDesktopUpdate(saved)).toEqual({ kind: 'offered' });
    expect(banner.showUpdateBanner).toHaveBeenCalledExactlyOnceWith(update, saved);
  });
});
