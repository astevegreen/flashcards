// The release workflows (`release-android.yml`, `release-desktop.yml`): the safety properties they
// rely on, read from the parsed YAML, and the inline bash of the steps whose logic is not in a
// script (the tag/version match, the Android signing-secret count), run for real.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (name) => parse(readFileSync(join(REPO_ROOT, '.github', 'workflows', name), 'utf8'));
const android = load('release-android.yml');
const desktop = load('release-desktop.yml');
const web = load('deploy-web.yml');
const publishPacks = load('publish-packs.yml');
const WORKFLOWS = { 'release-android': android, 'release-desktop': desktop };

const jobsOf = (wf) => Object.entries(wf.jobs);
const stepsOf = (job) => job.steps ?? [];
const stepNamed = (job, name) => {
  const step = stepsOf(job).find((s) => s.name === name);
  if (!step) throw new Error(`no step named "${name}"`);
  return step;
};
const SECRET_REF = /secrets\.(\w+)/g;
const secretsIn = (value) => [...JSON.stringify(value ?? {}).matchAll(SECRET_REF)].map((m) => m[1]);
// Names of the secrets a step or env map reads, ignoring the always-present GITHUB_TOKEN.
const sensitive = (names) => names.filter((n) => n !== 'GITHUB_TOKEN');

describe.each(Object.entries(WORKFLOWS))('%s: triggers and permissions', (_name, wf) => {
  it('runs only on a v* tag or by hand, never on pull requests', () => {
    expect(Object.keys(wf.on).sort()).toEqual(['push', 'workflow_dispatch']);
    expect(wf.on.push).toEqual({ tags: ['v*'] });
  });

  it('defaults the token to read-only contents', () => {
    expect(wf.permissions).toEqual({ contents: 'read' });
  });

  it('never cancels a release run midway', () => {
    expect(wf.concurrency['cancel-in-progress']).toBe(false);
  });

  it('pins third-party actions to a commit SHA (GitHub actions/* keep a major tag)', () => {
    const uses = jobsOf(wf).flatMap(([, job]) =>
      stepsOf(job)
        .map((s) => s.uses)
        .filter(Boolean),
    );
    expect(uses.length).toBeGreaterThan(0);
    for (const ref of uses) {
      const [action, version] = ref.split('@');
      if (action.startsWith('actions/')) expect(version).toMatch(/^v\d+$/);
      else expect(version).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  it('keeps ${{ }} expressions out of run scripts except step outputs', () => {
    for (const [, job] of jobsOf(wf)) {
      for (const step of stepsOf(job)) {
        for (const m of String(step.run ?? '').matchAll(/\$\{\{([^}]*)\}\}/g)) {
          expect(m[1].trim(), `${step.name}: ${m[0]}`).toMatch(/^steps\.[\w-]+\.outputs\.\w+$/);
        }
      }
    }
  });

  it('lets only the secrets it names reach any job, step or workflow env', () => {
    const allowed = new Set(
      wf === android
        ? [
            'ANDROID_UPLOAD_KEYSTORE_BASE64',
            'ANDROID_KEYSTORE_PASSWORD',
            'ANDROID_KEY_ALIAS',
            'ANDROID_KEY_PASSWORD',
          ]
        : [
            'AZURE_TENANT_ID',
            'AZURE_CLIENT_ID',
            'AZURE_CLIENT_SECRET',
            'WINDOWS_CERTIFICATE_PFX_BASE64',
            'WINDOWS_CERTIFICATE_PASSWORD',
            'TAURI_SIGNING_PRIVATE_KEY',
            'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
          ],
    );
    const used = sensitive(secretsIn(wf)).filter((n) => !n.startsWith('VITE_'));
    for (const name of used) expect(allowed.has(name), name).toBe(true);
  });
});

describe('release-android', () => {
  const job = android.jobs.bundle;

  it('runs inside the protected release environment', () => {
    expect(job.environment).toBe('release');
  });

  it('has one job with no write permission of its own', () => {
    expect(Object.keys(android.jobs)).toEqual(['bundle']);
    expect(job.permissions).toBeUndefined();
  });

  it('puts only public VITE_* settings in the job env', () => {
    const secretKeys = Object.entries(job.env)
      .filter(([, v]) => String(v).includes('secrets.'))
      .map(([k]) => k);
    expect(secretKeys.length).toBeGreaterThan(0);
    for (const key of secretKeys) expect(key).toMatch(/^VITE_/);
  });

  it('reads the signing secrets only in the signing and Gradle steps', () => {
    const holders = stepsOf(job)
      .filter((s) => secretsIn(s).some((n) => n.startsWith('ANDROID_')))
      .map((s) => s.name);
    expect(holders).toEqual(['Prepare the upload key', 'Gradle bundleRelease']);
  });

  it('checks the release env for the android target, personal when asked, unless skipped', () => {
    const step = stepNamed(job, 'Release settings check');
    expect(step.if).toBe("env.SKIP_ENV_CHECK != 'true'");
    expect(step.run).toContain('check-release-env.mjs --target android --personal');
    expect(step.run).toContain('check-release-env.mjs --target android\n');
  });

  it('only lets a hand-started run skip the check or go personal', () => {
    expect(job.env.PERSONAL).toContain("github.event_name == 'workflow_dispatch'");
    expect(job.env.SKIP_ENV_CHECK).toContain("github.event_name == 'workflow_dispatch'");
  });

  it('turns the licence gate off for a personal build', () => {
    const step = stepNamed(job, 'Personal build turns the licence gate off');
    expect(step.if).toBe("env.PERSONAL == 'true'");
    expect(step.run).toContain('VITE_ENABLE_LICENSE_GATE=false');
  });

  it('removes the keystore even when an earlier step fails, and never uploads to Play', () => {
    const rm = stepNamed(job, 'Remove the upload key');
    expect(rm.if).toBe('always()');
    expect(rm.run).toContain('upload-keystore.jks');
    expect(JSON.stringify(android)).not.toMatch(/upload-google-play|fastlane|r0adk1ll/i);
  });
});

describe('deploy-web', () => {
  const build = stepNamed(web.jobs.deploy, 'Build the web app');

  it('deploys the gated demo, with no licence keys, whatever the repository secrets say', () => {
    expect(build.env.VITE_ENABLE_LICENSE_GATE).toBe('true');
    expect(Object.keys(build.env)).not.toContain('VITE_LICENSE_PUBLIC_KEY');
    expect(Object.keys(build.env)).not.toContain('VITE_STORE_LICENSE_KEYS');
  });

  it('checks the release settings before it builds something it will deploy', () => {
    expect(build.run).toMatch(
      /if \[ "\$HAS_TOKEN" = "true" \]; then node scripts\/check-release-env\.mjs --target web; fi/,
    );
    expect(build.run).not.toContain('--personal');
  });
});

describe('release-desktop', () => {
  const { direct, store } = desktop.jobs;

  it('has the direct and store jobs', () => {
    expect(Object.keys(desktop.jobs)).toEqual(['direct', 'store']);
  });

  it('gives write access to the direct job only', () => {
    expect(direct.permissions).toEqual({ contents: 'write' });
    expect(store.permissions).toBeUndefined();
  });

  it('builds both channels free and unlocked: no licence gate, no licence keys', () => {
    expect(JSON.stringify(desktop)).not.toMatch(/VITE_\w*LICENSE/);
  });

  it('checks the env of its own target, unless a hand-started run skips it', () => {
    for (const [job, target] of [
      [direct, 'desktop'],
      [store, 'desktop-store'],
    ]) {
      const step = stepNamed(job, 'Release env check');
      expect(step.if).toBe('${{ !inputs.skip_env_check }}');
      expect(step.run).toBe(`node scripts/check-release-env.mjs --target ${target}`);
    }
  });

  it('builds the release config with the right variant, inside the workspace', () => {
    expect(stepNamed(direct, 'Release config (updater, code signing)').run).toBe(
      'node scripts/desktop-release-config.mjs --variant direct --out apps/desktop/src-tauri/release.conf.json',
    );
    expect(stepNamed(store, 'Release config (code signing; no updater)').run).toBe(
      'node scripts/desktop-release-config.mjs --variant store --out apps/desktop/src-tauri/release.conf.json',
    );
  });

  it('keeps the updater key out of the Store job, and the release out of its reach', () => {
    expect(sensitive(secretsIn(store))).not.toContain('TAURI_SIGNING_PRIVATE_KEY');
    expect(sensitive(secretsIn(store))).not.toContain('TAURI_SIGNING_PRIVATE_KEY_PASSWORD');
    expect(JSON.stringify(store)).not.toMatch(/tauri-action|releaseDraft|gh release/);
    expect(JSON.stringify(store.env ?? {})).not.toContain('GITHUB_TOKEN');
  });

  it('drafts the release (never publishes it) and gives the updater key only when the updater is on', () => {
    const step = stepNamed(direct, 'Build and draft the release');
    expect(step.with.releaseDraft).toBe(true);
    for (const key of ['TAURI_SIGNING_PRIVATE_KEY', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD']) {
      expect(step.env[key]).toContain("steps.release-config.outputs.updater == 'true'");
    }
  });

  it('keeps signing secrets out of workflow-level env so release-environment secrets resolve inside each job', () => {
    expect(desktop.env).toBeUndefined();
    for (const job of [direct, store]) {
      const wide = sensitive(secretsIn(job.env));
      expect(wide.filter((n) => !n.startsWith('VITE_'))).toEqual([
        'AZURE_CLIENT_ID',
        'WINDOWS_CERTIFICATE_PFX_BASE64',
      ]);
      // Both appear only as `!= ''` presence flags, never as values.
      expect(job.env.HAS_AZURE_SIGNING).toBe("${{ secrets.AZURE_CLIENT_ID != '' }}");
      expect(job.env.HAS_PFX).toBe("${{ secrets.WINDOWS_CERTIFICATE_PFX_BASE64 != '' }}");
    }
  });

  it('hands the Azure secrets only to the config and build steps', () => {
    for (const job of [direct, store]) {
      const holders = stepsOf(job)
        .filter((s) => secretsIn(s.env).some((n) => n.startsWith('AZURE_')))
        .map((s) => s.name);
      expect(holders.length).toBeGreaterThan(0);
      expect(
        holders.every((n) => /^(Release config|Build)/.test(n)),
        holders.join(),
      ).toBe(true);
    }
  });

  it('imports the PFX certificate only when there is one and Azure signing is off, picks the private-key leaf, and cleans up in finally', () => {
    for (const job of [direct, store]) {
      expect(job.environment).toBe('release');
      const step = stepNamed(job, 'Import the PFX signing certificate');
      expect(step.if).toBe("env.HAS_PFX == 'true' && env.HAS_AZURE_SIGNING != 'true'");
      expect(step.run).toContain('HasPrivateKey');
      expect(step.run).toContain('finally');
      expect(step.run).toContain('Remove-Item $pfx');
    }
  });
});

describe('deploy workflows', () => {
  it('gate live web and pack deploys behind the deploy environment', () => {
    expect(web.jobs.deploy.environment).toBe('deploy');
    expect(publishPacks.jobs['deploy-cloudflare-pages'].environment).toBe('deploy');
  });
});

// ---- the inline bash, run for real -----------------------------------------------------------

// The bash the steps run in. On Windows prefer Git for Windows' bash: `bash` on PATH can be
// System32's WSL launcher, which sees neither Windows paths nor node. A candidate is used only if a
// probe with the tools the steps need (node, base64, a file written into a temp dir) works.
const scratch = mkdtempSync(join(tmpdir(), 'release-workflows-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const fwd = (p) => p.replaceAll('\\', '/');

const bashCandidates = () => {
  if (process.platform !== 'win32') return ['bash'];
  const roots = [
    process.env.ProgramFiles,
    process.env.ProgramW6432,
    process.env['ProgramFiles(x86)'],
  ];
  if (process.env.LOCALAPPDATA) roots.push(join(process.env.LOCALAPPDATA, 'Programs'));
  const found = roots.filter(Boolean).map((r) => join(r, 'Git', 'bin', 'bash.exe'));
  // A Git for Windows outside the usual folders (Scoop, a portable copy): `git --exec-path` is
  // <root>/mingw64/libexec/git-core, so the root is three levels up.
  // eslint-disable-next-line sonarjs/no-os-command-from-path
  const exec = spawnSync('git', ['--exec-path'], { encoding: 'utf8', timeout: 10_000 });
  if (exec.status === 0 && exec.stdout.trim()) {
    found.push(resolve(exec.stdout.trim(), '..', '..', '..', 'bin', 'bash.exe'));
  }
  // Last, bash from PATH (Git Bash's own shell puts its bash there); the probe rejects WSL's.
  found.push('bash');
  return found;
};
const PROBE = 'node -p 42 && printf eA== | base64 --decode && echo ok > "$PROBE_DIR/probe"';
const findBash = () => {
  const probeDir = mkdtempSync(join(scratch, 'probe-'));
  for (const candidate of bashCandidates()) {
    const r = spawnSync(candidate, ['-c', PROBE], {
      encoding: 'utf8',
      timeout: 10_000, // a hanging candidate (WSL start-up) is skipped, not waited for
      env: { PATH: process.env.PATH, PROBE_DIR: fwd(probeDir) },
    });
    const out = (r.stdout ?? '').replaceAll('\r', ''); // a missing candidate has no stdout
    if (r.status === 0 && out === '42\nx' && existsSync(join(probeDir, 'probe'))) {
      return candidate;
    }
  }
  return undefined;
};
const bashPath = findBash();
const hasBash = bashPath !== undefined;
// Only a Windows machine without Git Bash may skip the inline-step tests; anywhere else (CI) a
// missing bash is a failure, so the tests cannot be skipped unnoticed.
if (!hasBash && process.platform !== 'win32') {
  throw new Error(
    'release-workflows: no working bash on this platform; the inline-step tests need it',
  );
}
if (!hasBash)
  console.warn('release-workflows: no Git Bash found, the inline-step tests are skipped');

const runStep = (step, { env = {}, cwd = scratch } = {}) =>
  spawnSync(bashPath, ['-c', step.run], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });

const TAG_STEPS = [
  ['release-android', android.jobs.bundle, 'Tag matches the root package.json version'],
  ['release-desktop', desktop.jobs.direct, 'The tag matches the app version'],
];

describe.skipIf(!hasBash).each(TAG_STEPS)('%s: tag check step', (_n, job, name) => {
  const step = stepNamed(job, name);
  const cwd = mkdtempSync(join(scratch, 'tag-'));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.2.3' }));

  it('only runs for a tag', () => {
    expect(step.if).toBe("github.ref_type == 'tag'");
  });

  it('passes when the tag is v plus the package.json version', () => {
    expect(runStep(step, { cwd, env: { GITHUB_REF_NAME: 'v1.2.3' } }).status).toBe(0);
  });

  it.each(['v1.2.4', '1.2.3', 'v1.2', 'v1.2.3-rc.1'])('fails for the tag %s', (tag) => {
    const r = runStep(step, { cwd, env: { GITHUB_REF_NAME: tag } });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('does not match package.json version 1.2.3 (expected v1.2.3)');
  });
});

describe.skipIf(!hasBash)('release-android: signing step', () => {
  const step = stepNamed(android.jobs.bundle, 'Prepare the upload key');
  const SIGNING = {
    KEYSTORE_BASE64: Buffer.from('not-a-real-keystore').toString('base64'),
    ANDROID_KEYSTORE_PASSWORD: 'store-pass',
    ANDROID_KEY_ALIAS: 'alias',
    ANDROID_KEY_PASSWORD: 'key-pass',
  };
  const setup = () => {
    const dir = mkdtempSync(join(scratch, 'sign-'));
    const files = {
      GITHUB_OUTPUT: fwd(join(dir, 'output')),
      GITHUB_ENV: fwd(join(dir, 'env')),
      GITHUB_STEP_SUMMARY: fwd(join(dir, 'summary')),
      RUNNER_TEMP: fwd(dir),
    };
    for (const key of ['GITHUB_OUTPUT', 'GITHUB_ENV', 'GITHUB_STEP_SUMMARY']) {
      writeFileSync(files[key], '');
    }
    const read = (key) => readFileSync(files[key], 'utf8');
    return { dir, files, read };
  };
  const blank = Object.fromEntries(Object.keys(SIGNING).map((k) => [k, '']));

  it('builds unsigned, and says so, when no signing secret is set', () => {
    const { files, read } = setup();
    const r = runStep(step, { env: { ...files, ...blank } });
    expect(r.status).toBe(0);
    expect(read('GITHUB_OUTPUT')).toBe('signed=false\n');
    expect(read('GITHUB_ENV')).toBe('');
    expect(read('GITHUB_STEP_SUMMARY')).toContain('**unsigned**');
  });

  it.each(Object.keys(SIGNING))('fails when only %s is missing', (missing) => {
    const { files, read } = setup();
    const r = runStep(step, { env: { ...files, ...SIGNING, [missing]: '' } });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('Only 3 of the 4 signing secrets are set');
    expect(read('GITHUB_OUTPUT')).toBe('');
  });

  it('fails when a single secret is set', () => {
    const { files } = setup();
    const r = runStep(step, {
      env: { ...files, ...blank, ANDROID_KEY_ALIAS: 'alias' },
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('Only 1 of the 4');
  });

  it('decodes the keystore into RUNNER_TEMP and exports its path when all four are set', () => {
    const { dir, files, read } = setup();
    const r = runStep(step, { env: { ...files, ...SIGNING } });
    expect(r.status).toBe(0);
    expect(read('GITHUB_OUTPUT')).toBe('signed=true\n');
    expect(read('GITHUB_ENV')).toBe(
      `ANDROID_KEYSTORE_PATH=${files.RUNNER_TEMP}/upload-keystore.jks\n`,
    );
    expect(readFileSync(join(dir, 'upload-keystore.jks'), 'utf8')).toBe('not-a-real-keystore');
    // Secret values are never echoed to the log.
    expect(r.stdout + r.stderr).not.toMatch(/store-pass|key-pass/);
  });
});

describe.skipIf(!hasBash)('release-android: keystore removal step', () => {
  it('deletes the keystore and tolerates its absence', () => {
    const step = stepNamed(android.jobs.bundle, 'Remove the upload key');
    const dir = mkdtempSync(join(scratch, 'rm-'));
    const file = join(dir, 'upload-keystore.jks');
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, 'x');
    const env = { RUNNER_TEMP: fwd(dir) };
    expect(runStep(step, { env }).status).toBe(0);
    expect(() => readFileSync(file)).toThrow();
    expect(runStep(step, { env }).status).toBe(0);
  });
});
