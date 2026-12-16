#!/usr/bin/env node
// Fails a release build whose public `VITE_*` settings are missing or unusable, before Vite bakes
// them into the bundle. The release workflows call it; `pnpm build`, `pnpm verify` and CI do not
// (a dev or CI build runs fine without any of them).
//
//   node scripts/check-release-env.mjs --target web|android|desktop|desktop-store
//        [--personal] [--env-file <path>]...
//
// Reads `process.env`, then each `--env-file` (KEY=VALUE lines; a file never overrides a variable
// the environment already sets, as Vite does). `--personal` checks a personal/family build: no
// licence gate, so neither the gate nor the licence key is required.
//
// What each target needs comes from what the app reads: `apps/web/src/main.tsx` (web and every
// shell), `apps/web/src/native-boot.ts` (the Capacitor and Tauri shells).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';

export const TARGETS = ['web', 'android', 'desktop', 'desktop-store'];

/** The placeholder key the app refuses (`PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX` in platform-web). */
export const PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX =
  '2f5e6f8c0b4a9d3e7c1f2a4b6d8e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a';

const isHttpsUrl = (value) => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

const isLicenseKey = (value) =>
  /^[0-9a-f]{64}$/.test(value.toLowerCase()) &&
  value.toLowerCase() !== PLACEHOLDER_LICENSE_PUBLIC_KEY_HEX;

/** Optional connectors: their absence only switches a feature off, so it warns. */
const OPTIONAL = {
  VITE_PACK_CATALOG_URL: 'no hosted dictionary and stroke pack catalog',
  VITE_STARTER_CATALOG_URL: 'no hosted starter-deck catalog',
  VITE_DROPBOX_APP_KEY: 'no Dropbox sync or file linking',
  VITE_MS_CLIENT_ID: 'no OneDrive sync or file linking',
};

const HTTPS = { valid: isHttpsUrl, problem: 'must be an https:// URL' };
const TRUE = (problem) => ({ valid: (v) => v === 'true', problem });
const PICKER_PAGE = {
  name: 'VITE_PICKER_PAGE_URL',
  why: 'the hosted picker.html the shell opens in the system browser',
  ...HTTPS,
};
const PICKER_API_KEY = {
  name: 'VITE_GOOGLE_API_KEY',
  why: 'Google Picker on the hosted picker page',
};

/** Google settings each target reads (main.tsx for web, native-boot.ts for the shells). */
const GOOGLE_SETTINGS = {
  web: [
    { name: 'VITE_GOOGLE_CLIENT_ID', why: 'Google sign-in (web OAuth client)' },
    {
      name: 'VITE_TOKEN_HELPER_URL',
      why: 'Google token exchange (the token-helper Worker)',
      ...HTTPS,
    },
    { name: 'VITE_GOOGLE_API_KEY', why: 'Google Picker (link files from Drive)' },
  ],
  android: [
    {
      name: 'VITE_GOOGLE_CLIENT_ID',
      why: 'native Google sign-in (the web client ID it asks tokens for)',
    },
    PICKER_API_KEY,
    PICKER_PAGE,
  ],
  desktop: [
    {
      name: 'VITE_GOOGLE_DESKTOP_CLIENT_ID',
      why: 'Google sign-in (desktop OAuth client, loopback)',
    },
    {
      name: 'VITE_GOOGLE_DESKTOP_CLIENT_SECRET',
      why: 'Google token exchange for the desktop OAuth client',
    },
    PICKER_API_KEY,
    PICKER_PAGE,
  ],
};
GOOGLE_SETTINGS['desktop-store'] = GOOGLE_SETTINGS.desktop;

/** Both Windows channels ship free and unlocked (owner, 13 Dec 2026). */
const UNLOCKED_TARGETS = ['desktop', 'desktop-store'];

/** Settings that would undo the owner's 13 Dec 2026 split if a release carried them. */
function forbiddenSettings(target, personal, value) {
  if (UNLOCKED_TARGETS.includes(target) && value('VITE_ENABLE_LICENSE_GATE') === 'true') {
    return [
      {
        name: 'VITE_ENABLE_LICENSE_GATE',
        why: 'must not be "true": desktop ships free and unlocked',
      },
    ];
  }
  if (target === 'web' && !personal && value('VITE_LICENSE_PUBLIC_KEY')) {
    return [
      { name: 'VITE_LICENSE_PUBLIC_KEY', why: 'must be unset: the web demo takes no licence keys' },
    ];
  }
  return [];
}

/** Every setting `target` must have, with how to tell a usable value. */
function requiredSettings(target, personal, value) {
  const settings = [...GOOGLE_SETTINGS[target]];
  if (personal || UNLOCKED_TARGETS.includes(target)) return settings;
  settings.push({
    name: 'VITE_ENABLE_LICENSE_GATE',
    why: 'the free tier of a phone store release or of the web demo',
    ...TRUE('must be "true" for this release; pass --personal for a personal/family build'),
  });
  // A phone build takes licence keys only with VITE_STORE_LICENSE_KEYS=true (native-boot.ts).
  if (target === 'android' && value('VITE_STORE_LICENSE_KEYS') === 'true') {
    settings.push({
      name: 'VITE_LICENSE_PUBLIC_KEY',
      why: 'verifying licence keys offline (scripts/license-keygen.mjs prints it)',
      valid: isLicenseKey,
      problem: 'must be the 64-hex-digit Ed25519 public key, not the placeholder',
    });
  }
  return settings;
}

/**
 * What `target` needs from `env`. Returns `missing` (unset or empty), `invalid` (set but unusable)
 * and `warnings` (optional features that will be off); the build may go ahead only when the first
 * two are empty.
 */
export function checkReleaseEnv({ target, env, personal = false }) {
  if (!TARGETS.includes(target)) {
    throw new Error(`Unknown target "${target}" (expected one of: ${TARGETS.join(', ')}).`);
  }
  const value = (name) => (env[name] ?? '').trim();
  const missing = [];
  const invalid = forbiddenSettings(target, personal, value);
  const warnings = [];
  for (const { name, why, valid, problem } of requiredSettings(target, personal, value)) {
    const v = value(name);
    if (!v) missing.push({ name, why });
    else if (valid && !valid(v)) invalid.push({ name, why: problem });
  }
  for (const [name, off] of Object.entries(OPTIONAL)) {
    if (!value(name)) warnings.push({ name, why: off });
  }
  return { missing, invalid, warnings };
}

/** The report the CLI prints; `ok` says whether the build may go ahead. */
export function formatReport(target, { missing, invalid, warnings }) {
  const lines = [];
  const ok = missing.length === 0 && invalid.length === 0;
  if (missing.length > 0) {
    lines.push(`Release env for "${target}": missing ${missing.length} required setting(s):`);
    for (const m of missing) lines.push(`  - ${m.name}: ${m.why}`);
  }
  if (invalid.length > 0) {
    lines.push(`Release env for "${target}": ${invalid.length} setting(s) set but unusable:`);
    for (const m of invalid) lines.push(`  - ${m.name}: ${m.why}`);
  }
  if (warnings.length > 0) {
    lines.push('Optional settings not set (the build works; these features are off):');
    for (const w of warnings) lines.push(`  - ${w.name}: ${w.why}`);
  }
  if (ok) lines.push(`Release env for "${target}": OK.`);
  return { ok, text: lines.join('\n') };
}

/** `process.env` plus each env file, the environment winning (as Vite loads them). */
export function loadEnv(baseEnv, envFiles) {
  const merged = {};
  for (const file of envFiles) Object.assign(merged, parseEnv(readFileSync(file, 'utf8')));
  return { ...merged, ...baseEnv };
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        target: { type: 'string' },
        personal: { type: 'boolean', default: false },
        'env-file': { type: 'string', multiple: true, default: [] },
      },
    }));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 2;
  }
  if (!values.target || !TARGETS.includes(values.target)) {
    console.error(
      `Usage: check-release-env.mjs --target ${TARGETS.join('|')} [--personal] [--env-file <path>]`,
    );
    return 2;
  }
  const report = formatReport(
    values.target,
    checkReleaseEnv({
      target: values.target,
      env: loadEnv(env, values['env-file']),
      personal: values.personal,
    }),
  );
  (report.ok ? console.log : console.error)(report.text);
  return report.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
