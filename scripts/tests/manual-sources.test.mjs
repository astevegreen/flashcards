// Offline tests for publishing the hand-downloaded Korean sources from a release.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { droppedPackIds } from '../packs/check-pack-continuity.mjs';
import { parseAssetName, planManualSources } from '../packs/manual-sources.mjs';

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

  it('ignores 우리말샘, unknown names and anything path-like', () => {
    for (const name of [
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
