#!/usr/bin/env node
/**
 * Stops a publish that would take a pack away from users: fails when the live `packs.json` lists a
 * pack id that the newly built catalog lacks (say, the weekly run built no KRDict because the
 * manual source was missing). A live site that doesn't answer yet (first deploy) passes.
 *
 * Usage:
 *   node scripts/packs/check-pack-continuity.mjs --catalog dist-static/packs/packs.json \
 *     --live-url https://…/packs/packs.json [--allow-drop]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Pack ids in `live` but not in `next` (both parsed `packs.json`), in live order. */
export function droppedPackIds(live, next) {
  const kept = new Set((next.packs ?? []).map((p) => p.id));
  return (live.packs ?? []).map((p) => p.id).filter((id) => !kept.has(id));
}

function parseArgs(argv) {
  const out = { catalog: undefined, liveUrl: undefined, allowDrop: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--catalog') out.catalog = argv[++i];
    else if (argv[i] === '--live-url') out.liveUrl = argv[++i];
    else if (argv[i] === '--allow-drop') out.allowDrop = true;
  }
  if (!out.catalog || !out.liveUrl) throw new Error('--catalog and --live-url are required');
  return out;
}

/**
 * Fetches the live catalog: `undefined` when the site doesn't exist yet (its host doesn't resolve,
 * or 404). Any other network failure is retried once and then thrown, so a blip can't let a
 * dropping build through.
 */
async function fetchLiveCatalog(liveUrl, fetchImpl) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetchImpl(liveUrl, { headers: { 'Cache-Control': 'no-cache' } });
    } catch (err) {
      if (err?.cause?.code === 'ENOTFOUND') return undefined;
      if (attempt >= 2) {
        throw new Error(`GET ${liveUrl} failed: ${err?.cause?.code ?? err}`, { cause: err });
      }
      continue;
    }
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`GET ${liveUrl} failed: HTTP ${res.status}`);
    return res.json();
  }
}

/** Throws when the new catalog `next` drops a live pack and `allowDrop` is off. */
export async function checkContinuity({
  next,
  liveUrl,
  allowDrop = false,
  fetchImpl = fetch,
  log = console.log,
}) {
  const live = await fetchLiveCatalog(liveUrl, fetchImpl);
  if (!live) {
    log(`No live catalog at ${liveUrl}; nothing to compare.`);
    return;
  }
  const dropped = droppedPackIds(live, next);
  if (dropped.length === 0) {
    log('Every live pack is in the new build.');
    return;
  }
  const msg = `The new build drops live pack(s): ${dropped.join(', ')}.`;
  if (allowDrop) {
    log(`${msg} Allowed by --allow-drop.`);
    return;
  }
  throw new Error(
    `${msg} Upload the missing source to the manual-sources release (see docs/publishing-packs.md), or rerun with allow_drop.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  checkContinuity({
    next: JSON.parse(readFileSync(opts.catalog, 'utf8')),
    liveUrl: opts.liveUrl,
    allowDrop: opts.allowDrop,
  }).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
