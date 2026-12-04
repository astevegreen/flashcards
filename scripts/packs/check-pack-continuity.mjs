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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const next = JSON.parse(readFileSync(opts.catalog, 'utf8'));
  let res;
  try {
    res = await fetch(opts.liveUrl, { headers: { 'Cache-Control': 'no-cache' } });
  } catch (err) {
    console.log(
      `No live catalog at ${opts.liveUrl} (${err.cause?.code ?? err.message}); nothing to compare.`,
    );
    return;
  }
  if (res.status === 404) {
    console.log(`No live catalog at ${opts.liveUrl} (404); nothing to compare.`);
    return;
  }
  if (!res.ok) throw new Error(`GET ${opts.liveUrl} failed: HTTP ${res.status}`);
  const dropped = droppedPackIds(await res.json(), next);
  if (dropped.length === 0) {
    console.log('Every live pack is in the new build.');
    return;
  }
  const msg = `The new build drops live pack(s): ${dropped.join(', ')}.`;
  if (opts.allowDrop) {
    console.log(`${msg} Allowed by --allow-drop.`);
    return;
  }
  throw new Error(
    `${msg} Upload the missing source to the manual-sources release (see docs/publishing-packs.md), or rerun with allow_drop.`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
