// `scripts/check-release-env.mjs`: what each release target needs, and the CLI's exit codes.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX as APP_PLACEHOLDER } from '../../packages/platform-web/src/purchase/web-license-purchase.ts';
import {
  checkReleaseEnv,
  formatReport,
  loadEnv,
  PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX,
} from '../check-release-env.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// A throwaway 32-byte value in hex: the check reads only its shape.
const KEY = 'ab'.repeat(32);

const names = (list) => list.map((m) => m.name);
const without = (env, ...keys) =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !keys.includes(k)));

const COMMERCIAL = { VITE_ENABLE_LICENSE_GATE: 'true' };
const WEB = {
  ...COMMERCIAL,
  VITE_GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
  VITE_TOKEN_HELPER_URL: 'https://token-helper.example.test',
  VITE_GOOGLE_API_KEY: 'api-key',
  VITE_LICENSE_PUBLIC_KEY: KEY,
};
const ANDROID = {
  ...COMMERCIAL,
  VITE_GOOGLE_CLIENT_ID: 'web-client.apps.googleusercontent.com',
  VITE_GOOGLE_API_KEY: 'api-key',
  VITE_PICKER_PAGE_URL: 'https://app.example.test/picker.html',
};
const DESKTOP_STORE = {
  ...COMMERCIAL,
  VITE_GOOGLE_DESKTOP_CLIENT_ID: 'desktop-client.apps.googleusercontent.com',
  VITE_GOOGLE_DESKTOP_CLIENT_SECRET: 'desktop-secret',
  VITE_GOOGLE_API_KEY: 'api-key',
  VITE_PICKER_PAGE_URL: 'https://app.example.test/picker.html',
};
const DESKTOP = { ...DESKTOP_STORE, VITE_STORE_LICENSE_KEYS: 'true', VITE_LICENSE_PUBLIC_KEY: KEY };

describe('checkReleaseEnv', () => {
  it('passes a complete env for each target', () => {
    for (const [target, env] of [
      ['web', WEB],
      ['android', ANDROID],
      ['desktop', DESKTOP],
      ['desktop-store', DESKTOP_STORE],
    ]) {
      const result = checkReleaseEnv({ target, env });
      expect(result.missing, target).toEqual([]);
      expect(result.invalid, target).toEqual([]);
    }
  });

  it('lists every missing web setting, the licence key included while the gate is on', () => {
    const { missing } = checkReleaseEnv({ target: 'web', env: {} });
    expect(names(missing)).toEqual([
      'VITE_GOOGLE_CLIENT_ID',
      'VITE_TOKEN_HELPER_URL',
      'VITE_GOOGLE_API_KEY',
      'VITE_ENABLE_LICENSE_GATE',
      'VITE_LICENSE_PUBLIC_KEY',
    ]);
  });

  it('treats blank values as missing', () => {
    const { missing } = checkReleaseEnv({
      target: 'android',
      env: { ...ANDROID, VITE_PICKER_PAGE_URL: '   ' },
    });
    expect(names(missing)).toEqual(['VITE_PICKER_PAGE_URL']);
  });

  it('needs the picker page on the shells, and the desktop OAuth client on desktop', () => {
    expect(names(checkReleaseEnv({ target: 'android', env: {} }).missing)).toContain(
      'VITE_PICKER_PAGE_URL',
    );
    const desktop = names(checkReleaseEnv({ target: 'desktop-store', env: {} }).missing);
    expect(desktop).toContain('VITE_GOOGLE_DESKTOP_CLIENT_ID');
    expect(desktop).toContain('VITE_GOOGLE_DESKTOP_CLIENT_SECRET');
    expect(desktop).not.toContain('VITE_GOOGLE_CLIENT_ID');
  });

  it('asks a store build for the licence key only when it accepts licence keys', () => {
    for (const [target, env] of [
      ['android', ANDROID],
      ['desktop-store', DESKTOP_STORE],
    ]) {
      expect(checkReleaseEnv({ target, env }).missing, target).toEqual([]);
      const keysOn = checkReleaseEnv({ target, env: { ...env, VITE_STORE_LICENSE_KEYS: 'true' } });
      expect(names(keysOn.missing), target).toEqual(['VITE_LICENSE_PUBLIC_KEY']);
    }
  });

  it('requires licence keys on the direct-download desktop build', () => {
    const off = checkReleaseEnv({
      target: 'desktop',
      env: { ...DESKTOP, VITE_STORE_LICENSE_KEYS: 'false' },
    });
    expect(names(off.invalid)).toEqual(['VITE_STORE_LICENSE_KEYS']);
    const withoutKeys = without(DESKTOP, 'VITE_STORE_LICENSE_KEYS');
    expect(names(checkReleaseEnv({ target: 'desktop', env: withoutKeys }).missing)).toEqual([
      'VITE_STORE_LICENSE_KEYS',
    ]);
  });

  it('refuses a gate that is not "true", a placeholder or malformed key, and non-https URLs', () => {
    const { invalid } = checkReleaseEnv({
      target: 'web',
      env: {
        ...WEB,
        VITE_ENABLE_LICENSE_GATE: 'yes',
        VITE_LICENSE_PUBLIC_KEY: PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX,
        VITE_TOKEN_HELPER_URL: 'http://token-helper.example.test',
      },
    });
    expect(names(invalid).sort()).toEqual([
      'VITE_ENABLE_LICENSE_GATE',
      'VITE_LICENSE_PUBLIC_KEY',
      'VITE_TOKEN_HELPER_URL',
    ]);
    const short = checkReleaseEnv({
      target: 'web',
      env: { ...WEB, VITE_LICENSE_PUBLIC_KEY: 'ab' },
    });
    expect(names(short.invalid)).toEqual(['VITE_LICENSE_PUBLIC_KEY']);
    expect(PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX).toBe(APP_PLACEHOLDER);
  });

  it('skips the gate and the licence key for a personal build', () => {
    const personal = without(WEB, 'VITE_ENABLE_LICENSE_GATE', 'VITE_LICENSE_PUBLIC_KEY');
    const result = checkReleaseEnv({ target: 'web', env: personal, personal: true });
    expect(result.missing).toEqual([]);
    expect(result.invalid).toEqual([]);
  });

  it('only warns about optional connectors', () => {
    const result = checkReleaseEnv({ target: 'web', env: WEB });
    expect(names(result.warnings)).toEqual([
      'VITE_PACK_CATALOG_URL',
      'VITE_STARTER_CATALOG_URL',
      'VITE_DROPBOX_APP_KEY',
      'VITE_MS_CLIENT_ID',
    ]);
    expect(formatReport('web', result).ok).toBe(true);
  });

  it('rejects an unknown target', () => {
    expect(() => checkReleaseEnv({ target: 'ios', env: {} })).toThrow(/Unknown target/);
  });
});

describe('check-release-env CLI', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'release-env-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  // Only PATH and SystemRoot from the parent: a developer's own VITE_* must not leak in.
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-release-env.mjs'), ...args], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? '', ...env },
    });

  it('exits 1 and names what is missing', () => {
    const res = run(['--target', 'android']);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('missing');
    expect(res.stderr).toContain('VITE_PICKER_PAGE_URL');
  });

  it('exits 0 for a complete env, read from the environment and env files', () => {
    expect(run(['--target', 'android'], ANDROID).status).toBe(0);
    const file = join(tmp, '.env.release');
    writeFileSync(
      file,
      Object.entries(ANDROID)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n'),
    );
    const res = run(['--target', 'android', '--env-file', file]);
    expect(res.stdout).toContain('OK');
    expect(res.status).toBe(0);
  });

  it('exits 2 without a known target', () => {
    expect(run([]).status).toBe(2);
    expect(run(['--target', 'ios']).status).toBe(2);
  });

  it('lets the environment win over an env file', () => {
    const file = join(tmp, '.env.override');
    writeFileSync(file, 'VITE_PICKER_PAGE_URL=https://file.example.test/picker.html\n');
    expect(loadEnv({ VITE_PICKER_PAGE_URL: 'https://env.example.test' }, [file])).toEqual({
      VITE_PICKER_PAGE_URL: 'https://env.example.test',
    });
  });
});
