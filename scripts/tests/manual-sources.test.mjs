// Offline tests for publishing the hand-downloaded Korean sources from a release.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkContinuity, droppedPackIds } from '../packs/check-pack-continuity.mjs';
import { fillManualSources, parseAssetName, planManualSources } from '../packs/manual-sources.mjs';

const RELEASE_URL = 'https://api.github.com/repos/o/r/releases/tags/manual-sources';
const quiet = () => {};

/** A fetch stub serving `routes[url]` (a Response or a function returning one or throwing). */
function stubFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const route = routes[url];
    if (route === undefined) return new Response('nope', { status: 404 });
    return typeof route === 'function' ? route() : route.clone();
  };
  return { fetchImpl, calls };
}

const json = (body) => new Response(JSON.stringify(body), { status: 200 });

const asset = (name, digest) => ({
  name,
  browser_download_url: `https://example.test/${name}`,
  ...(digest ? { digest } : {}),
});

describe('manual-sources release assets', () => {
  it('reads the source and version from the asset name', () => {
    expect(parseAssetName('krdict-2026-11-19.zip')).toMatchObject({
      source: { dir: 'krdict', flag: '--krdict-version' },
      version: '2026-11-19',
    });
    expect(parseAssetName('kaikki-ko-2026-10-30.jsonl.gz')?.source.dir).toBe('kaikki-ko');
    expect(parseAssetName('krdict-2026-11-19.part2.xml')?.version).toBe('2026-11-19.part2');
  });

  it('ignores 우리말샘, unknown names, a file type the source never reads, and anything path-like', () => {
    for (const name of [
      'kaikki-ko-2026-10-30.xml',
      'krdict-2026-11-19.jsonl.gz',
      'urimalsam-2026-11-01.zip',
      'krdict.zip',
      'krdict-latest.zip',
      'krdict-2026-11-19.exe',
      '../krdict-2026-11-19.zip',
      'krdict-2026-11-19/../../x.zip',
    ]) {
      expect(parseAssetName(name), name).toBeUndefined();
    }
  });

  it('plans downloads, version flags and checks digests', () => {
    const sha = 'a'.repeat(64);
    const plan = planManualSources([
      asset('krdict-2026-11-19.zip', `sha256:${sha}`),
      asset('kaikki-ko-2026-10-30.jsonl.gz'),
      asset('notes.txt'),
    ]);
    expect(plan.downloads).toEqual([
      {
        name: 'krdict-2026-11-19.zip',
        url: 'https://example.test/krdict-2026-11-19.zip',
        dir: 'krdict',
        sha256: sha,
      },
      {
        name: 'kaikki-ko-2026-10-30.jsonl.gz',
        url: 'https://example.test/kaikki-ko-2026-10-30.jsonl.gz',
        dir: 'kaikki-ko',
        sha256: undefined,
      },
    ]);
    expect(plan.versionFlags).toEqual([
      '--krdict-version',
      '2026-11-19',
      '--kaikki-version',
      '2026-10-30',
    ]);
    expect(plan.ignored).toEqual(['notes.txt']);
  });

  it('refuses two versions of one source, which would merge into one pack', () => {
    expect(() =>
      planManualSources([asset('krdict-2026-11-19.zip'), asset('krdict-2026-12-01.zip')]),
    ).toThrow(/two krdict versions/);
  });

  it('an empty release builds no Korean pack and passes no flags', () => {
    expect(planManualSources([])).toEqual({ downloads: [], versionFlags: [], ignored: [] });
  });

  it('the publish workflow fills the cache from the release before the fetch', () => {
    const wf = readFileSync(
      new URL('../../.github/workflows/publish-packs.yml', import.meta.url),
      'utf8',
    );
    const manual = wf.indexOf('scripts/packs/manual-sources.mjs');
    const fetch = wf.indexOf('scripts/fetch-upstream-packs.mjs --dir');
    expect(manual).toBeGreaterThan(0);
    expect(manual).toBeLessThan(fetch);
    expect(wf).toMatch(/\$MANUAL_FLAGS/);
    expect(wf).toMatch(/check-pack-continuity\.mjs/);
  });
});

describe('pack continuity', () => {
  const catalog = (...ids) => ({ packs: ids.map((id) => ({ id })) });

  it('lists live packs the new build lacks', () => {
    expect(
      droppedPackIds(
        catalog('dict-jmdict', 'dict-krdict', 'dict-kaikki-ko'),
        catalog('dict-jmdict'),
      ),
    ).toEqual(['dict-krdict', 'dict-kaikki-ko']);
  });

  it('adding a pack is fine', () => {
    expect(droppedPackIds(catalog('dict-jmdict'), catalog('dict-jmdict', 'dict-krdict'))).toEqual(
      [],
    );
    expect(droppedPackIds({}, catalog('dict-jmdict'))).toEqual([]);
  });
});

describe('fillManualSources', () => {
  const bytes = Buffer.from('<LexicalResource/>');
  const sha = createHash('sha256').update(bytes).digest('hex');
  const assetUrl = 'https://cdn.test/krdict-2026-11-19.xml';

  /** A cache dir holding an older export, as a cache restored from last week would. */
  function staleCache() {
    const dir = mkdtempSync(join(tmpdir(), 'manual-sources-'));
    for (const sub of ['krdict', 'kaikki-ko']) mkdirSync(join(dir, sub));
    writeFileSync(join(dir, 'krdict', 'krdict-2026-01-01.xml'), 'old');
    writeFileSync(join(dir, 'kaikki-ko', 'kaikki-ko-2026-01-01.jsonl'), 'old');
    return dir;
  }

  it('replaces the old export with the release asset and returns its version flag', async () => {
    const dir = staleCache();
    const { fetchImpl, calls } = stubFetch({
      [RELEASE_URL]: json({
        assets: [
          {
            name: 'krdict-2026-11-19.xml',
            browser_download_url: assetUrl,
            digest: `sha256:${sha}`,
          },
        ],
      }),
      [assetUrl]: new Response(bytes),
    });
    const flags = await fillManualSources({
      repo: 'o/r',
      dir,
      token: 't0k',
      fetchImpl,
      log: quiet,
    });
    expect(flags).toEqual(['--krdict-version', '2026-11-19']);
    expect(readdirSync(join(dir, 'krdict'))).toEqual(['krdict-2026-11-19.xml']);
    expect(readdirSync(join(dir, 'kaikki-ko'))).toEqual([]);
    expect(calls[0].init.headers.Authorization).toBe('Bearer t0k');
    expect(calls[1].init.headers).toBeUndefined();
  });

  it('a missing release empties the folders and passes no flags', async () => {
    const dir = staleCache();
    const { fetchImpl } = stubFetch({});
    expect(await fillManualSources({ repo: 'o/r', dir, fetchImpl, log: quiet })).toEqual([]);
    expect(readdirSync(join(dir, 'krdict'))).toEqual([]);
    expect(readdirSync(join(dir, 'kaikki-ko'))).toEqual([]);
  });

  it('refuses an asset whose bytes differ from the release digest', async () => {
    const { fetchImpl } = stubFetch({
      [RELEASE_URL]: json({
        assets: [
          {
            name: 'krdict-2026-11-19.xml',
            browser_download_url: assetUrl,
            digest: `sha256:${'0'.repeat(64)}`,
          },
        ],
      }),
      [assetUrl]: new Response(bytes),
    });
    await expect(
      fillManualSources({ repo: 'o/r', dir: staleCache(), fetchImpl, log: quiet }),
    ).rejects.toThrow(/does not match/);
  });

  it('a failing release lookup fails the run', async () => {
    const { fetchImpl } = stubFetch({ [RELEASE_URL]: new Response('', { status: 500 }) });
    await expect(
      fillManualSources({ repo: 'o/r', dir: staleCache(), fetchImpl, log: quiet }),
    ).rejects.toThrow(/HTTP 500/);
  });
});

describe('checkContinuity', () => {
  const LIVE = 'https://p.pages.dev/packs/packs.json';
  const next = { packs: [{ id: 'dict-jmdict' }] };
  const live = json({ packs: [{ id: 'dict-jmdict' }, { id: 'dict-krdict' }] });
  const netError = (code) => () => {
    throw new TypeError('fetch failed', { cause: { code } });
  };

  it('fails a build that drops a live pack, unless allowDrop', async () => {
    const { fetchImpl } = stubFetch({ [LIVE]: live });
    await expect(checkContinuity({ next, liveUrl: LIVE, fetchImpl, log: quiet })).rejects.toThrow(
      /dict-krdict/,
    );
    await expect(
      checkContinuity({ next, liveUrl: LIVE, allowDrop: true, fetchImpl, log: quiet }),
    ).resolves.toBeUndefined();
  });

  it('passes when the site does not exist yet (404 or unresolvable host)', async () => {
    for (const route of [undefined, netError('ENOTFOUND')]) {
      const { fetchImpl } = stubFetch(route ? { [LIVE]: route } : {});
      await expect(
        checkContinuity({ next, liveUrl: LIVE, fetchImpl, log: quiet }),
      ).resolves.toBeUndefined();
    }
  });

  it('retries a network blip once, then fails rather than letting a drop through', async () => {
    let n = 0;
    const flaky = () => (n++ === 0 ? netError('ECONNRESET')() : live.clone());
    const once = stubFetch({ [LIVE]: flaky });
    await expect(
      checkContinuity({ next, liveUrl: LIVE, fetchImpl: once.fetchImpl, log: quiet }),
    ).rejects.toThrow(/dict-krdict/);
    expect(once.calls).toHaveLength(2);

    const down = stubFetch({ [LIVE]: netError('ECONNRESET') });
    await expect(
      checkContinuity({ next, liveUrl: LIVE, fetchImpl: down.fetchImpl, log: quiet }),
    ).rejects.toThrow(/ECONNRESET/);
  });

  describe('a 522 from a Pages project', () => {
    const DEPLOYS =
      'https://api.cloudflare.com/client/v4/accounts/acct/pages/projects/p/deployments';
    const cloudflare = { accountId: 'acct', apiToken: 'tok' };
    const blank = () => new Response('', { status: 522 });
    const run = (routes, cf = cloudflare) => {
      const stub = stubFetch({ [LIVE]: blank, ...routes });
      const result = checkContinuity({
        next,
        liveUrl: LIVE,
        fetchImpl: stub.fetchImpl,
        log: quiet,
        cloudflare: cf,
      });
      return { result, calls: stub.calls };
    };

    it('passes when the project has never been deployed', async () => {
      const { result, calls } = run({ [DEPLOYS]: json({ success: true, result: [] }) });
      await expect(result).resolves.toBeUndefined();
      expect(calls.at(-1).init.headers.Authorization).toBe('Bearer tok');
    });

    it('refuses when the project has deployments (an outage)', async () => {
      const { result } = run({ [DEPLOYS]: json({ success: true, result: [{ id: 'd1' }] }) });
      await expect(result).rejects.toThrow(/HTTP 522.*1 deployment/);
    });

    it('refuses when the deployments lookup fails', async () => {
      for (const route of [
        new Response('', { status: 403 }),
        netError('ECONNRESET'),
        json({ success: false, result: null }),
      ]) {
        await expect(run({ [DEPLOYS]: route }).result).rejects.toThrow(/HTTP 522/);
      }
    });

    it('refuses without Cloudflare credentials', async () => {
      await expect(run({}, {}).result).rejects.toThrow(/HTTP 522.*no Cloudflare/);
    });
  });

  it('a server error fails the check', async () => {
    const { fetchImpl } = stubFetch({ [LIVE]: new Response('', { status: 503 }) });
    await expect(checkContinuity({ next, liveUrl: LIVE, fetchImpl, log: quiet })).rejects.toThrow(
      /HTTP 503/,
    );
  });
});
