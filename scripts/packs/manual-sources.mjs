#!/usr/bin/env node
/**
 * Puts the hand-downloaded Korean sources where `fetch-upstream-packs.mjs` looks for them, from
 * the assets of one GitHub release, so the publish workflow can build the Korean packs too.
 *
 * KRDict and Kaikki can't be fetched unattended (see fetch-upstream-packs.mjs). The owner uploads
 * each export once to the release (default tag `manual-sources`), named `<source>-<version>.<ext>`:
 *
 *   krdict-2026-11-19.zip           → .cache/upstream-open-data/krdict/     (--krdict-version 2026-11-19)
 *   kaikki-ko-2026-10-30.jsonl.gz   → .cache/upstream-open-data/kaikki-ko/  (--kaikki-version 2026-10-30)
 *
 * 우리말샘 is left out on purpose: its examples that cite a source (출전) must be dropped before a
 * pack is built, and that filter isn't written yet (docs/follow-ups.md).
 *
 * Every run empties those folders first, so a cache restored from an older week never mixes an old
 * export with a new one, and a source removed from the release stops being built. A missing release
 * leaves them empty. The version flags for fetch-upstream-packs.mjs go to stdout; logs to stderr.
 *
 * Usage:
 *   node scripts/packs/manual-sources.mjs --repo <owner>/<name> [--tag manual-sources] [--dir <cache-dir>]
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The manual sources a release may carry: asset prefix, cache folder, version flag, and the
 * extensions fetch-upstream-packs.mjs reads for it (anything else would build no pack).
 */
export const MANUAL_SOURCES = [
  { prefix: 'krdict', dir: 'krdict', flag: '--krdict-version', exts: ['zip', 'xml', 'xml.gz'] },
  { prefix: 'kaikki-ko', dir: 'kaikki-ko', flag: '--kaikki-version', exts: ['jsonl', 'jsonl.gz'] },
];

const ASSET_RE =
  /^(krdict|kaikki-ko)-(\d{4}-\d{2}-\d{2}(?:[.-][0-9A-Za-z]+)*?)\.(zip|xml\.gz|xml|jsonl\.gz|jsonl)$/;

/** `krdict-2026-11-19.zip` → `{ source, version }`; any other name → undefined. */
export function parseAssetName(name) {
  const m = ASSET_RE.exec(name);
  if (!m) return undefined;
  const source = MANUAL_SOURCES.find((s) => s.prefix === m[1]);
  return source.exts.includes(m[3]) ? { source, version: m[2] } : undefined;
}

/**
 * Decides what to download from a release's assets (`{ name, browser_download_url, digest? }`).
 * Several files of one source must share a version; two versions of one source is an error,
 * because both would be parsed into one pack.
 */
export function planManualSources(assets) {
  const downloads = [];
  const ignored = [];
  const versions = new Map();
  for (const asset of assets) {
    const parsed = parseAssetName(asset.name);
    if (!parsed) {
      ignored.push(asset.name);
      continue;
    }
    const seen = versions.get(parsed.source.prefix);
    if (seen !== undefined && seen !== parsed.version) {
      throw new Error(
        `Release has two ${parsed.source.prefix} versions (${seen}, ${parsed.version}); delete the old asset.`,
      );
    }
    versions.set(parsed.source.prefix, parsed.version);
    downloads.push({
      name: asset.name,
      url: asset.browser_download_url,
      dir: parsed.source.dir,
      sha256: /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')?.[1],
    });
  }
  const versionFlags = MANUAL_SOURCES.filter((s) => versions.has(s.prefix)).flatMap((s) => [
    s.flag,
    versions.get(s.prefix),
  ]);
  return { downloads, versionFlags, ignored };
}

function parseArgs(argv) {
  const out = { repo: undefined, tag: 'manual-sources', dir: '.cache/upstream-open-data' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') out.repo = argv[++i];
    else if (argv[i] === '--tag') out.tag = argv[++i];
    else if (argv[i] === '--dir') out.dir = argv[++i];
  }
  if (!out.repo) throw new Error('--repo <owner>/<name> is required');
  return out;
}

async function fetchRelease(repo, tag, token, fetchImpl) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'flashcards-pack-builder',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchImpl(
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    { headers },
  );
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`Release lookup ${repo}@${tag} failed: HTTP ${res.status}`);
  return res.json();
}

/**
 * Empties the manual source folders under `dir`, refills them from the release and returns the
 * version flags for fetch-upstream-packs.mjs (`[]` when there is no release).
 */
export async function fillManualSources({
  repo,
  tag = 'manual-sources',
  dir,
  token,
  fetchImpl = fetch,
  log = console.error,
}) {
  for (const s of MANUAL_SOURCES) {
    rmSync(join(dir, s.dir), { recursive: true, force: true });
    mkdirSync(join(dir, s.dir), { recursive: true });
  }
  const release = await fetchRelease(repo, tag, token, fetchImpl);
  if (!release) {
    log(`! No release "${tag}" in ${repo}: no Korean sources to build.`);
    return [];
  }
  const plan = planManualSources(release.assets ?? []);
  for (const name of plan.ignored) log(`  ignoring release asset ${name}`);
  for (const d of plan.downloads) {
    // Public release assets need no token, and a token must not follow the redirect to the CDN.
    const res = await fetchImpl(d.url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`GET ${d.name} failed: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const sha256 = createHash('sha256').update(buf).digest('hex');
    if (d.sha256 && d.sha256 !== sha256) {
      throw new Error(`${d.name}: sha256 ${sha256} does not match the release's ${d.sha256}`);
    }
    writeFileSync(join(dir, d.dir, d.name), buf);
    log(`✓ ${d.name} → ${d.dir}/ (${(buf.byteLength / 1024 / 1024).toFixed(1)} MB)`);
  }
  return plan.versionFlags;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  fillManualSources({
    repo: opts.repo,
    tag: opts.tag,
    dir: resolve(opts.dir),
    token: process.env.GITHUB_TOKEN,
  })
    .then((flags) => process.stdout.write(flags.join(' ') + '\n'))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
