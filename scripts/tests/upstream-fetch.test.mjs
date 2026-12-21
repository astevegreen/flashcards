// Offline tests for the upstream pack downloads: retries, the GitHub token, and the cached fallback.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeError,
  fetchBytes,
  MAX_FALLBACK_AGE_DAYS,
  refreshSource,
  resolveKanjivgRelease,
  RETRY_DELAYS_MS,
  UnavailableError,
} from '../packs/upstream-fetch.mjs';
import { sha256Hex } from '../packs/upstream-pins.mjs';

const URL_ = 'https://example.test/kanjidic2.xml.gz';
const ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const networkError = () =>
  new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });

/** Offline I/O: each call takes the next answer (an Error is thrown); the last one repeats. */
function io(...answers) {
  let i = 0;
  const fetchImpl = vi.fn(async () => {
    const answer = answers[Math.min(i++, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return new Response(answer.body ?? '', { status: answer.status ?? 200 });
  });
  return { fetchImpl, sleep: vi.fn(async () => {}), log: vi.fn() };
}

describe('fetchBytes', () => {
  it('retries network errors, 429 and 5xx with growing waits', async () => {
    const net = io(networkError(), { status: 503 }, { status: 429 }, { body: 'data' });
    expect((await fetchBytes(URL_, net)).toString()).toBe('data');
    expect(net.sleep.mock.calls.map(([ms]) => ms)).toEqual(RETRY_DELAYS_MS);
  });

  it('gives up with the URL and the underlying reason', async () => {
    const net = io(networkError());
    const err = await fetchBytes(URL_, net).catch((e) => e);
    expect(err).toBeInstanceOf(UnavailableError);
    expect(err.message).toContain(URL_);
    expect(err.message).toContain('UND_ERR_CONNECT_TIMEOUT');
    expect(net.fetchImpl).toHaveBeenCalledTimes(ATTEMPTS);
  });

  it.each([404, 403])('does not retry a download that answers %i', async (status) => {
    const net = io({ status });
    const err = await fetchBytes(URL_, net).catch((e) => e);
    expect(err).not.toBeInstanceOf(UnavailableError);
    expect(err.message).toContain(`HTTP ${status}`);
    expect(net.fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('describes errors without a cause too', () => {
    expect(describeError(new Error('plain'))).toBe('plain');
    expect(describeError('text')).toBe('text');
  });
});

describe('resolveKanjivgRelease', () => {
  const release = {
    body: JSON.stringify({
      tag_name: 'r20260101',
      assets: [{ name: 'kanjivg-20260101.xml.gz', browser_download_url: 'https://dl.test/k.gz' }],
    }),
  };
  const prev = { version: 'r20250816', url: 'https://dl.test/old.gz' };

  it('sends the token when there is one', async () => {
    const net = io(release);
    expect(await resolveKanjivgRelease({ token: 'abc', ...net })).toEqual({
      tag: 'r20260101',
      url: 'https://dl.test/k.gz',
    });
    const [url, init] = net.fetchImpl.mock.calls[0];
    expect(new URL(url).host).toBe('api.github.com');
    expect(init.headers.Authorization).toBe('Bearer abc');

    const anonymous = io(release);
    await resolveKanjivgRelease(anonymous);
    expect(anonymous.fetchImpl.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
  });

  it('retries a rate-limited lookup', async () => {
    const warn = vi.fn();
    const found = await resolveKanjivgRelease({ prev, warn, ...io({ status: 403 }, release) });
    expect(found.tag).toBe('r20260101');
    expect(warn).not.toHaveBeenCalled();
  });

  it('falls back to the cached release when rate-limited, and fails without one', async () => {
    const warn = vi.fn();
    expect(await resolveKanjivgRelease({ prev, warn, ...io({ status: 403 }) })).toEqual({
      tag: prev.version,
      url: prev.url,
    });
    expect(warn).toHaveBeenCalledOnce();
    await expect(resolveKanjivgRelease({ warn, ...io({ status: 403 }) })).rejects.toThrow(
      /HTTP 403/,
    );
  });
});

describe('refreshSource', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const daysAgo = (n) => new Date(now - n * 86_400_000).toISOString();
  const target = { key: 'kanjidic2', file: 'kanjidic2.xml.gz', url: URL_ };
  const old = Buffer.from('last week');
  const prev = { file: 'raw/x', url: URL_, sha256: sha256Hex(old), fetched_at: daysAgo(7) };
  let dir;
  let dest;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'upstream-fetch-'));
    dest = join(dir, target.file);
    writeFileSync(dest, old);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (over, ...answers) => {
    const net = io(...answers);
    const warn = vi.fn();
    const result = refreshSource({ target, prev, dest, force: true, now, warn, ...net, ...over });
    return { result, warn, net };
  };

  it('downloads and records a fresh copy, and never sends a token', async () => {
    const { result, net } = run({}, { body: 'new' });
    expect(await result).toMatchObject({ sha256: sha256Hex(Buffer.from('new')), bytes: 3 });
    expect(readFileSync(dest, 'utf8')).toBe('new');
    expect(net.fetchImpl.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
  });

  it('reuses the cached copy without a request unless forced', async () => {
    const { result, net } = run({ force: false }, networkError());
    expect(await result).toBe(prev);
    expect(net.fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps last week’s copy when the source is down, with a warning', async () => {
    const { result, warn } = run({}, networkError());
    expect(await result).toEqual({ ...prev, refresh_failed: true });
    expect(warn).toHaveBeenCalledOnce();
    expect(readFileSync(dest)).toEqual(old);
  });

  it('downloads a kept copy again on the next run, even without force', async () => {
    const { result } = run(
      { force: false, prev: { ...prev, refresh_failed: true } },
      { body: 'new' },
    );
    expect(await result).not.toHaveProperty('refresh_failed');
    expect(readFileSync(dest, 'utf8')).toBe('new');
  });

  it.each([
    ['too old', { prev: { ...prev, fetched_at: daysAgo(MAX_FALLBACK_AGE_DAYS + 1) } }],
    ['of unknown age', { prev: { ...prev, fetched_at: undefined } }],
    ['not the recorded bytes', { prev: { ...prev, sha256: sha256Hex(Buffer.from('other')) } }],
    ['unrecorded', { prev: undefined }],
    ['off the repo pin', { target: { ...target, sha256: sha256Hex(Buffer.from('pinned')) } }],
    ['another version', { target: { ...target, version: 'v2' }, prev: { ...prev, version: 'v1' } }],
  ])('fails when the cached copy is %s', async (_, over) => {
    await expect(run(over, networkError()).result).rejects.toThrow(UnavailableError);
  });

  it('never hides a missing file or a wrong hash behind the cached copy', async () => {
    await expect(run({}, { status: 404 }).result).rejects.toThrow(/HTTP 404/);
    const pinned = { ...target, sha256: prev.sha256 };
    await expect(run({ target: pinned }, { body: 'tampered' }).result).rejects.toThrow(
      /does not match the pinned/,
    );
    expect(readFileSync(dest)).toEqual(old);
  });
});

it('the publish workflow gives the fetch step the token', () => {
  const wf = readFileSync(
    new URL('../../.github/workflows/publish-packs.yml', import.meta.url),
    'utf8',
  );
  const step = wf.split(/\n {6}- name: /).find((s) => s.includes('fetch-upstream-packs.mjs --dir'));
  expect(step).toContain('GITHUB_TOKEN: ${{ github.token }}');
});
