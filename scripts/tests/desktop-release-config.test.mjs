// `scripts/desktop-release-config.mjs`: the updater and code-signing merge config of a desktop
// release build, each only when its secrets exist.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_TIMESTAMP_URL,
  desktopReleaseConfig,
  main,
  safeOutPath,
} from '../desktop-release-config.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const ENDPOINT = 'https://github.com/owner/repo/releases/latest/download/latest.json';
const UPDATER = {
  TAURI_UPDATER_PUBKEY: 'dW50cnVzdGVkIGNvbW1lbnQ6IHRocm93YXdheQ==',
  TAURI_SIGNING_PRIVATE_KEY: 'throwaway-private',
  UPDATER_ENDPOINT: ENDPOINT,
};
const AZURE = {
  AZURE_TENANT_ID: 't',
  AZURE_CLIENT_ID: 'c',
  AZURE_CLIENT_SECRET: 's',
  AZURE_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net',
  AZURE_SIGNING_ACCOUNT: 'acct',
  AZURE_SIGNING_CERT_PROFILE: 'profile-1',
};
const THUMBPRINT = 'AB'.repeat(20);

const run = (variant, env) => desktopReleaseConfig({ variant, env });

describe('updater', () => {
  it('direct build with the key pair: updater artifacts on, pubkey and endpoint merged', () => {
    const r = run('direct', UPDATER);
    expect(r.errors).toEqual([]);
    expect(r.updater).toBe(true);
    expect(r.config).toEqual({
      bundle: { createUpdaterArtifacts: true },
      plugins: {
        updater: {
          pubkey: UPDATER.TAURI_UPDATER_PUBKEY,
          endpoints: [ENDPOINT],
          windows: { installMode: 'passive' },
        },
      },
    });
  });

  it('is off without the key pair, or with only half of it', () => {
    for (const env of [
      {},
      { ...UPDATER, TAURI_UPDATER_PUBKEY: '' },
      { ...UPDATER, TAURI_SIGNING_PRIVATE_KEY: ' ' },
    ]) {
      const r = run('direct', env);
      expect(r.errors).toEqual([]);
      expect(r.updater).toBe(false);
      expect(r.config).toEqual({});
    }
  });

  it('is always off in the Microsoft Store build', () => {
    const r = run('store', UPDATER);
    expect(r.updater).toBe(false);
    expect(r.config).toEqual({});
  });

  it('refuses an endpoint that is not https', () => {
    const r = run('direct', { ...UPDATER, UPDATER_ENDPOINT: 'http://example.test/latest.json' });
    expect(r.errors).toEqual([expect.stringContaining('UPDATER_ENDPOINT')]);
  });
});

describe('code signing', () => {
  it('is off without secrets', () => {
    expect(run('direct', {}).signing).toBe('none');
  });

  it('Azure Artifact Signing sets the sign command', () => {
    const r = run('store', AZURE);
    expect(r.errors).toEqual([]);
    expect(r.signing).toBe('azure');
    expect(r.config.bundle.windows.signCommand).toBe(
      'artifact-signing-cli -e https://eus.codesigning.azure.net -a acct -c profile-1 -d Flashcards %1',
    );
  });

  it('half an Azure setup stops the build rather than ship unsigned', () => {
    const r = run('direct', { ...AZURE, AZURE_CLIENT_SECRET: '' });
    expect(r.errors).toEqual([expect.stringContaining('AZURE_CLIENT_SECRET')]);
  });

  it('refuses Azure values that would split the sign command', () => {
    const r = run('direct', { ...AZURE, AZURE_SIGNING_ACCOUNT: 'my acct' });
    expect(r.errors).toEqual([expect.stringContaining('AZURE_SIGNING_ACCOUNT')]);
  });

  it('a PFX thumbprint signs with signtool, sha256 and a timestamp', () => {
    const r = run('direct', { WINDOWS_CERTIFICATE_THUMBPRINT: THUMBPRINT });
    expect(r.signing).toBe('pfx');
    expect(r.config.bundle.windows).toEqual({
      certificateThumbprint: THUMBPRINT,
      digestAlgorithm: 'sha256',
      timestampUrl: DEFAULT_TIMESTAMP_URL,
    });
    const bad = run('direct', { WINDOWS_CERTIFICATE_THUMBPRINT: 'nope' });
    expect(bad.errors).toEqual([expect.stringContaining('THUMBPRINT')]);
  });

  it('merges with the updater config', () => {
    const r = run('direct', { ...UPDATER, ...AZURE });
    expect(r.config.bundle).toEqual({
      createUpdaterArtifacts: true,
      windows: { signCommand: expect.stringContaining('artifact-signing-cli') },
    });
    expect(r.config.plugins.updater.endpoints).toEqual([ENDPOINT]);
  });
});

describe('CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-release-config-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes the config and the step outputs', () => {
    const out = join(dir, 'release.json');
    const githubOutput = join(dir, 'github-output');
    expect(
      main(['--variant', 'direct', '--out', out], {
        ...UPDATER,
        GITHUB_OUTPUT: githubOutput,
        RUNNER_TEMP: dir,
      }),
    ).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8')).plugins.updater.endpoints).toEqual([ENDPOINT]);
    expect(readFileSync(githubOutput, 'utf8')).toBe('updater=true\nsigning=none\n');
  });

  it('exits 1 on a config error and 2 on bad arguments', () => {
    const out = join(dir, 'bad.json');
    expect(main(['--variant', 'direct', '--out', out], { ...AZURE, AZURE_TENANT_ID: '' })).toBe(1);
    expect(main(['--variant', 'nightly', '--out', out], {})).toBe(2);
    expect(main(['--variant', 'direct'], {})).toBe(2);
  });

  it('writes only a .json file inside the repository or RUNNER_TEMP', () => {
    const env = { RUNNER_TEMP: dir };
    const outside = join(dir, '..', 'escaped.json');
    expect(main(['--variant', 'direct', '--out', outside], env)).toBe(2);
    expect(existsSync(outside)).toBe(false);
    expect(main(['--variant', 'direct', '--out', join(dir, 'x.txt')], env)).toBe(2);
    // Without RUNNER_TEMP the temp folder is outside every allowed root.
    expect(main(['--variant', 'direct', '--out', join(dir, 'x.json')], {})).toBe(2);
    expect(safeOutPath('../../outside.json', {})).toBeUndefined();
    expect(safeOutPath(join(REPO_ROOT, 'scripts'), {})).toBeUndefined();
    expect(safeOutPath(join(REPO_ROOT, 'apps/desktop/src-tauri/release.conf.json'), {})).toBe(
      resolve(REPO_ROOT, 'apps/desktop/src-tauri/release.conf.json'),
    );
  });
});
