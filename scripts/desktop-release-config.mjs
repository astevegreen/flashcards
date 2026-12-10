#!/usr/bin/env node
// Writes the Tauri merge config a desktop release build adds with `tauri build --config <file>`:
// the in-app updater (direct-download build only) and Windows code signing, each only when its
// secrets exist. `.github/workflows/release-desktop.yml` calls it; nothing else does.
//
//   node scripts/desktop-release-config.mjs --variant direct|store --out <file>
//
// Reads the environment:
//   Updater (direct only; both or neither):
//     TAURI_UPDATER_PUBKEY        public key (`pnpm tauri signer generate` prints it); a variable
//     TAURI_SIGNING_PRIVATE_KEY   its private key; a secret, read by `tauri build` itself
//     UPDATER_ENDPOINT            https URL of latest.json (the workflow passes this repo's
//                                 GitHub Releases `releases/latest/download/latest.json`)
//   Code signing, one of:
//     Azure Artifact Signing: AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET (secrets, read
//       by artifact-signing-cli) and AZURE_SIGNING_ENDPOINT, AZURE_SIGNING_ACCOUNT,
//       AZURE_SIGNING_CERT_PROFILE (variables)
//     A PFX certificate the workflow imported: WINDOWS_CERTIFICATE_THUMBPRINT
//       (WINDOWS_TIMESTAMP_URL overrides the timestamp server)
//
// With nothing set it writes `{}`: an unsigned build without updater artifacts.
// When GITHUB_OUTPUT is set it also writes `updater=` and `signing=` for later steps.
import { appendFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const VARIANTS = ['direct', 'store'];

const AZURE_SECRETS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'];
const AZURE_VARIABLES = [
  'AZURE_SIGNING_ENDPOINT',
  'AZURE_SIGNING_ACCOUNT',
  'AZURE_SIGNING_CERT_PROFILE',
];
// RFC 3161 timestamp servers answer on plain http; the timestamp they return is itself signed.
// eslint-disable-next-line sonarjs/no-clear-text-protocols -- see above
export const DEFAULT_TIMESTAMP_URL = 'http://timestamp.digicert.com'; // NOSONAR (S5332)

const isHttpsUrl = (value) => {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
};

/** A sign-command argument: no spaces or shell characters, so the command line splits cleanly. */
const isPlainArg = (value) => /^[\w.:/-]+$/.test(value);

function updaterConfig(variant, value, notes, errors) {
  const pubkey = value('TAURI_UPDATER_PUBKEY');
  const privateKey = value('TAURI_SIGNING_PRIVATE_KEY');
  if (variant === 'store') {
    notes.push('updater: off (the Microsoft Store updates this build)');
    return undefined;
  }
  if (!pubkey && !privateKey) {
    notes.push('updater: off (no TAURI_UPDATER_PUBKEY / TAURI_SIGNING_PRIVATE_KEY)');
    return undefined;
  }
  if (!pubkey || !privateKey) {
    const absent = pubkey ? 'TAURI_SIGNING_PRIVATE_KEY' : 'TAURI_UPDATER_PUBKEY';
    notes.push(`updater: off (${absent} is not set; the updater needs the key pair)`);
    return undefined;
  }
  const endpoint = value('UPDATER_ENDPOINT');
  if (!isHttpsUrl(endpoint)) {
    errors.push('UPDATER_ENDPOINT must be the https:// URL of latest.json');
    return undefined;
  }
  notes.push(`updater: on (${endpoint})`);
  return {
    bundle: { createUpdaterArtifacts: true },
    plugins: {
      updater: { pubkey, endpoints: [endpoint], windows: { installMode: 'passive' } },
    },
  };
}

function signingConfig(value, notes, errors) {
  const azureSet = [...AZURE_SECRETS, ...AZURE_VARIABLES].filter((name) => value(name));
  if (azureSet.length > 0) {
    const absent = [...AZURE_SECRETS, ...AZURE_VARIABLES].filter((name) => !value(name));
    if (absent.length > 0) {
      errors.push(`Azure Artifact Signing is half set up: missing ${absent.join(', ')}`);
      return { method: 'none' };
    }
    const [endpoint, account, profile] = AZURE_VARIABLES.map((name) => value(name));
    if (!isHttpsUrl(endpoint)) errors.push('AZURE_SIGNING_ENDPOINT must be an https:// URL');
    for (const [name, v] of [
      ['AZURE_SIGNING_ACCOUNT', account],
      ['AZURE_SIGNING_CERT_PROFILE', profile],
    ]) {
      if (!isPlainArg(v)) errors.push(`${name} may hold only letters, digits and . : / - _`);
    }
    if (value('WINDOWS_CERTIFICATE_THUMBPRINT')) {
      notes.push('signing: Azure Artifact Signing wins over the PFX certificate');
    }
    notes.push('signing: Azure Artifact Signing');
    return {
      method: 'azure',
      config: {
        bundle: {
          windows: {
            signCommand: `artifact-signing-cli -e ${endpoint} -a ${account} -c ${profile} -d Flashcards %1`,
          },
        },
      },
    };
  }
  const thumbprint = value('WINDOWS_CERTIFICATE_THUMBPRINT').replaceAll(/\s/g, '');
  if (thumbprint) {
    if (!/^[0-9A-Fa-f]{40}$/.test(thumbprint)) {
      errors.push('WINDOWS_CERTIFICATE_THUMBPRINT must be the 40-hex-digit SHA-1 thumbprint');
      return { method: 'none' };
    }
    const timestampUrl = value('WINDOWS_TIMESTAMP_URL') || DEFAULT_TIMESTAMP_URL;
    notes.push('signing: PFX certificate (signtool)');
    return {
      method: 'pfx',
      config: {
        bundle: {
          windows: { certificateThumbprint: thumbprint, digestAlgorithm: 'sha256', timestampUrl },
        },
      },
    };
  }
  notes.push('signing: off (no Azure Artifact Signing or PFX secrets): installers are unsigned');
  return { method: 'none' };
}

/** Deep-merges plain objects (b wins). */
function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) {
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object'
        ? merge(out[k], v)
        : v;
  }
  return out;
}

/**
 * The merge config for `variant` from `env`, what it turned on (`updater`, `signing`), notes for
 * the log and errors that must stop the build.
 */
export function desktopReleaseConfig({ variant, env }) {
  if (!VARIANTS.includes(variant)) {
    throw new Error(`Unknown variant "${variant}" (expected one of: ${VARIANTS.join(', ')}).`);
  }
  const value = (name) => (env[name] ?? '').trim();
  const notes = [];
  const errors = [];
  const updater = updaterConfig(variant, value, notes, errors);
  const signing = signingConfig(value, notes, errors);
  const config = merge(updater ?? {}, signing.config);
  return { config, updater: updater !== undefined, signing: signing.method, notes, errors };
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * `out` resolved, when it is a `.json` file inside the repository or the runner's temp folder
 * (`RUNNER_TEMP`); otherwise undefined, so a stray `..` cannot write elsewhere.
 */
export function safeOutPath(out, env = process.env) {
  const target = resolve(out);
  if (extname(target).toLowerCase() !== '.json') return undefined;
  const roots = [REPO_ROOT, env.RUNNER_TEMP].filter(Boolean).map((root) => resolve(root));
  const inside = (root) => {
    const rel = relative(root, target);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  };
  return roots.some(inside) ? target : undefined;
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { variant: { type: 'string' }, out: { type: 'string' } },
    }));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 2;
  }
  if (!values.variant || !VARIANTS.includes(values.variant) || !values.out) {
    console.error(`Usage: desktop-release-config.mjs --variant ${VARIANTS.join('|')} --out <file>`);
    return 2;
  }
  const result = desktopReleaseConfig({ variant: values.variant, env });
  for (const note of result.notes) console.log(note);
  if (result.errors.length > 0) {
    for (const error of result.errors) console.error(`error: ${error}`);
    return 1;
  }
  const out = safeOutPath(values.out, env);
  if (!out) {
    console.error(
      `error: --out must be a .json file inside the repository${env.RUNNER_TEMP ? ' or RUNNER_TEMP' : ''}`,
    );
    return 2;
  }
  // `out` passed safeOutPath (a .json file inside the repository or RUNNER_TEMP); Sonar's taint
  // check does not see that guard, so the write is marked as reviewed, as in license-keygen.mjs.
  writeFileSync(out, `${JSON.stringify(result.config, null, 2)}\n`); // NOSONAR (jssecurity:S8707)
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `updater=${result.updater}\nsigning=${result.signing}\n`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
