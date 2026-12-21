// Network side of `scripts/fetch-upstream-packs.mjs`: retries, readable errors, and the fallback to
// last week's cached copy. `fetchImpl` and `sleep` are injected so `pnpm test` can check it offline.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { assertPinnedDownload, cachedCopyMatches, sha256Hex } from './upstream-pins.mjs';

/** Waits before the 2nd, 3rd and 4th attempt. */
export const RETRY_DELAYS_MS = [5_000, 15_000, 45_000];
const ATTEMPT_TIMEOUT_MS = 120_000;
/** A rolling source older than this fails the run instead of being published again. */
export const MAX_FALLBACK_AGE_DAYS = 30;

const KANJIVG_LATEST = 'https://api.github.com/repos/KanjiVG/kanjivg/releases/latest';

/** The source could not be reached (as opposed to answering "gone" or with the wrong bytes). */
export class UnavailableError extends Error {}

/** `fetch failed` alone says nothing: the reason is in the error's `cause`. */
export function describeError(err) {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause;
  const reason = cause?.code ?? cause?.message;
  return reason ? `${err.message} (${reason})` : err.message;
}

const isTransientStatus = (status) => status === 408 || status === 429 || status >= 500;

/**
 * GETs `url` and returns its body, retrying network errors, 408, 429 and 5xx (plus any status in
 * `alsoRetry`). Throws `UnavailableError` once the attempts run out; any other status throws at once.
 */
export async function fetchBytes(
  url,
  { headers = {}, alsoRetry = [], fetchImpl = fetch, sleep = delay, log = console.warn } = {},
) {
  for (let attempt = 0; ; attempt++) {
    let reason;
    try {
      const res = await fetchImpl(url, {
        redirect: 'follow',
        headers,
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      reason = `HTTP ${res.status}`;
      if (!isTransientStatus(res.status) && !alsoRetry.includes(res.status)) {
        throw new Error(`GET ${url} failed: ${reason}`);
      }
    } catch (err) {
      // Our own "gone" error above; everything else here is a network failure or a timeout.
      if (reason) throw err;
      reason = describeError(err);
    }
    const wait = RETRY_DELAYS_MS[attempt];
    if (wait === undefined) {
      throw new UnavailableError(`GET ${url} failed after ${attempt + 1} attempts: ${reason}`);
    }
    log(`GET ${url} failed: ${reason}; retrying in ${wait / 1000} s`);
    await sleep(wait);
  }
}

/** Warns, as a GitHub annotation on a runner so a stale pack is visible on the run's page. */
export function warnStale(message) {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `! ${message}`);
}

/**
 * The latest KanjiVG release. `token` only lifts GitHub's rate limit, which runners sharing an
 * address use up. When the lookup is unavailable, the release already in the cache is used, however
 * old: a tagged release never changes, and new ones are rare.
 */
export async function resolveKanjivgRelease({ token, prev, warn = warnStale, ...io } = {}) {
  let body;
  try {
    body = await fetchBytes(KANJIVG_LATEST, {
      ...io,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'flashcards-pack-builder',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      alsoRetry: [403], // GitHub's rate limit answers 403 as well as 429.
    });
  } catch (err) {
    if (!(err instanceof UnavailableError) || !prev?.version || !prev.url) throw err;
    warn(`KanjiVG release lookup: ${err.message}. Using the cached release ${prev.version}.`);
    return { tag: prev.version, url: prev.url };
  }
  const rel = JSON.parse(body.toString('utf8'));
  const asset = rel.assets.find((a) => /^kanjivg-\d{8}\.xml\.gz$/.test(a.name));
  if (!asset) throw new Error(`KanjiVG release ${rel.tag_name} has no single-file .xml.gz asset`);
  return { tag: rel.tag_name, url: asset.browser_download_url };
}

/**
 * Whether the cached `buf` may stand in for a download of `target` that is unavailable: it must be
 * the bytes recorded in `prev`, match the target's pin and version, and, for a rolling source,
 * be at most `MAX_FALLBACK_AGE_DAYS` old.
 */
export function canFallBack(target, buf, prev, now = Date.now()) {
  if (!prev?.sha256 || sha256Hex(buf) !== prev.sha256) return false;
  if (!cachedCopyMatches(target, buf, prev)) return false;
  if (target.version) return prev.version === target.version;
  if (target.sha256) return true;
  const age = now - Date.parse(prev.fetched_at);
  return age <= MAX_FALLBACK_AGE_DAYS * 86_400_000;
}

/**
 * Brings `dest` up to date with `target` and returns its `sources.json` record. A copy kept because
 * its source was unavailable is marked `refresh_failed`, so the next run downloads it even without
 * `force` (the workflow's weekly cache would otherwise keep it all week).
 */
export async function refreshSource({
  target,
  prev,
  dest,
  force = false,
  now = Date.now(),
  log = console.log,
  warn = warnStale,
  ...io
}) {
  const cached = existsSync(dest) ? readFileSync(dest) : undefined;
  const outdated =
    prev?.refresh_failed || (target.version && prev?.version && prev.version !== target.version);
  if (!force && !outdated && cached && cachedCopyMatches(target, cached, prev)) {
    log(`✓ ${target.file} (cached)`);
    return prev;
  }
  let buf;
  try {
    buf = await fetchBytes(target.url, {
      ...io,
      headers: { 'User-Agent': 'flashcards-pack-builder/1.0 (+open-data pack compiler)' },
    });
  } catch (err) {
    if (!(err instanceof UnavailableError) || !cached || !canFallBack(target, cached, prev, now)) {
      throw err;
    }
    warn(`${target.file}: ${err.message}. Using the cached copy from ${prev.fetched_at}.`);
    return { ...prev, refresh_failed: true };
  }
  const sha256 = assertPinnedDownload(target, buf, prev);
  writeFileSync(dest, buf);
  log(`↓ ${target.url} … ${(buf.byteLength / 1024 / 1024).toFixed(1)} MB`);
  return {
    file: `raw/${target.file}`,
    url: target.url,
    ...(target.version ? { version: target.version } : {}),
    bytes: buf.byteLength,
    sha256,
    fetched_at: new Date(now).toISOString(),
  };
}
