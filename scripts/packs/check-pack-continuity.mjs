#!/usr/bin/env node
/**
 * Stops a publish that would take a pack away from users: fails when the live `packs.json` lists a
 * pack id that the newly built catalog lacks (say, the weekly run built no KRDict because the
 * manual source was missing). A live site that doesn't exist yet (first deploy) passes.
 *
 * A Cloudflare Pages project that has never been deployed answers 522, which an outage can also
 * answer. With `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` set, a 522 counts as "nothing
 * live" only when the project's own deployments list is empty; without them, or when that lookup
 * fails, a 522 still fails the check.
 *
 * Usage:
 *   node scripts/packs/check-pack-continuity.mjs --catalog dist-static/packs/packs.json \
 *     --live-url https://<project>.pages.dev/packs/packs.json [--allow-drop]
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
 * True only when the Cloudflare API says the Pages project behind `liveUrl` has no deployments.
 * Throws on anything else (no credentials, not a `*.pages.dev` URL, API failure, a non-empty
 * list), so only a provably empty project turns a 522 into a pass.
 */
async function pagesProjectIsEmpty(liveUrl, cloudflare, fetchImpl) {
  const refuse = (why) => {
    throw new Error(`GET ${liveUrl} failed: HTTP 522, and ${why}`);
  };
  if (!cloudflare?.accountId || !cloudflare?.apiToken) {
    refuse('no Cloudflare credentials to check whether the project was ever deployed');
  }
  const host = new URL(liveUrl).hostname;
  const project = host.endsWith('.pages.dev') ? host.slice(0, -'.pages.dev'.length) : '';
  if (!project || project.includes('.')) refuse(`${host} is not a Pages project host`);
  const api = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflare.accountId)}/pages/projects/${encodeURIComponent(project)}/deployments`;
  let res;
  let body;
  try {
    res = await fetchImpl(api, { headers: { Authorization: `Bearer ${cloudflare.apiToken}` } });
    body = res.ok ? await res.json() : undefined;
  } catch (err) {
    refuse(`the deployments lookup failed: ${err?.cause?.code ?? err}`);
  }
  if (!res.ok) refuse(`the deployments lookup answered HTTP ${res.status}`);
  if (body?.success !== true || !Array.isArray(body.result)) {
    refuse('the deployments lookup returned no list');
  }
  if (body.result.length > 0) {
    refuse(
      `project ${project} has ${body.result.length} deployment(s), so this looks like an outage`,
    );
  }
  return true;
}

/**
 * Fetches the live catalog: `undefined` when the site doesn't exist yet (its host doesn't resolve,
 * 404, or 522 from a Pages project with no deployments). Any other network failure is retried once
 * and then thrown, so a blip can't let a dropping build through.
 */
async function fetchLiveCatalog(liveUrl, fetchImpl, cloudflare) {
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
    return readLiveResponse(res, liveUrl, fetchImpl, cloudflare);
  }
}

/** The parsed live catalog, or `undefined` for a site with nothing deployed yet. */
async function readLiveResponse(res, liveUrl, fetchImpl, cloudflare) {
  if (res.status === 404) return undefined;
  if (res.status === 522 && (await pagesProjectIsEmpty(liveUrl, cloudflare, fetchImpl))) {
    return undefined;
  }
  if (!res.ok) throw new Error(`GET ${liveUrl} failed: HTTP ${res.status}`);
  return res.json();
}

/** Throws when the new catalog `next` drops a live pack and `allowDrop` is off. */
export async function checkContinuity({
  next,
  liveUrl,
  allowDrop = false,
  fetchImpl = fetch,
  log = console.log,
  cloudflare,
}) {
  const live = await fetchLiveCatalog(liveUrl, fetchImpl, cloudflare);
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
    cloudflare: {
      accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
      apiToken: process.env.CLOUDFLARE_API_TOKEN,
    },
  }).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
