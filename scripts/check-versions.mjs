#!/usr/bin/env node
// The app has one version: the root package.json `version`. The shells read it rather than repeat
// it: Tauri's tauri.conf.json points `version` at that file, and the Android build.gradle parses
// it for versionName and derives versionCode from it (the formula below, kept identical to the
// Gradle one). Xcode cannot read JSON, so iOS reads `apps/mobile/ios/version.xcconfig`, which this
// script writes from root (`--write`): MARKETING_VERSION is the version and CURRENT_PROJECT_VERSION
// (CFBundleVersion) is the Android versionCode, so both stores see the same build number. This
// check fails when a shell stops following root (version.xcconfig stale included), or when root's
// version cannot become a Play versionCode or a Windows MSI version. Run by
// scripts/tests/check-versions.test.mjs (so by `pnpm test` and `pnpm verify`), and by hand:
// `node scripts/check-versions.mjs` (check) or `node scripts/check-versions.mjs --write` (after a
// version bump, rewrite version.xcconfig).
//
// `apps/desktop/src-tauri/Cargo.toml` keeps its own crate version: nothing ships or reads it (the
// bundle, installer and Windows file version all come from tauri.conf.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** What tauri.conf.json's `version` must say: the root package.json, relative to the config. */
export const TAURI_VERSION_REF = '../../../package.json';

/** Play refuses a versionCode at or above this. */
export const PLAY_MAX_VERSION_CODE = 2_100_000_000;

/** The Gradle formula's text, which the check expects to find verbatim in build.gradle. */
export const GRADLE_VERSION_CODE_FORMULA = 'major * 1000000 + minor * 10000 + patch * 100 + 99';

/** `MAJOR.MINOR.PATCH` as numbers, or an error saying why `version` can't ship. */
export function parseReleaseVersion(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version));
  if (!m) return { error: `version "${version}" must be MAJOR.MINOR.PATCH (no prerelease yet)` };
  const [major, minor, patch] = m.slice(1).map(Number);
  if (major > 2099 || minor > 99 || patch > 99) {
    return {
      error: `version "${version}" is past the Android versionCode scheme (major <= 2099, minor and patch <= 99)`,
    };
  }
  // Windows MSI ProductVersion: major and minor <= 255, patch <= 65535.
  if (major > 255)
    return { error: `version "${version}" is past the Windows MSI limit (major <= 255)` };
  return { major, minor, patch };
}

/** The Android versionCode for `version` (the Gradle formula), or throws. */
export function androidVersionCode(version) {
  const parsed = parseReleaseVersion(version);
  if (parsed.error) throw new Error(parsed.error);
  const { major, minor, patch } = parsed;
  return major * 1_000_000 + minor * 10_000 + patch * 100 + 99;
}

/** The xcconfig the iOS target reads its version from, relative to the repo root. */
export const IOS_VERSION_XCCONFIG = 'apps/mobile/ios/version.xcconfig';
const IOS_DEBUG_XCCONFIG = 'apps/mobile/ios/debug.xcconfig';
const IOS_PBXPROJ = 'apps/mobile/ios/App/App.xcodeproj/project.pbxproj';

/** What version.xcconfig must hold for `version` (throws when the version can't ship). */
export function iosVersionXcconfig(version) {
  return [
    '// Generated from the root package.json version by `node scripts/check-versions.mjs --write`.',
    '// Do not edit: bump the root version and rerun it. CURRENT_PROJECT_VERSION is the Android',
    '// versionCode (scripts/check-versions.mjs).',
    `MARKETING_VERSION = ${version}`,
    `CURRENT_PROJECT_VERSION = ${androidVersionCode(version)}`,
    '',
  ].join('\n');
}

/** The iOS project's problems: version.xcconfig stale, or a target setting that overrides it. */
function checkIos(read, version, canShip) {
  const problems = [];
  const fix = 'run `node scripts/check-versions.mjs --write`';
  let xcconfig = null;
  try {
    xcconfig = read(IOS_VERSION_XCCONFIG);
  } catch {
    problems.push(`${IOS_VERSION_XCCONFIG}: missing; ${fix}`);
  }
  if (
    xcconfig !== null &&
    canShip &&
    xcconfig.replace(/\r\n/g, '\n') !== iosVersionXcconfig(version)
  ) {
    problems.push(`${IOS_VERSION_XCCONFIG}: does not match the root version ${version}; ${fix}`);
  }
  const debugLines = read(IOS_DEBUG_XCCONFIG)
    .split(/\r?\n/)
    .map((line) => line.trim());
  if (!debugLines.includes('#include "version.xcconfig"')) {
    problems.push(`${IOS_DEBUG_XCCONFIG}: must #include "version.xcconfig"`);
  }
  const pbxproj = read(IOS_PBXPROJ);
  // Build settings in the project override the xcconfig, so the version must not be set there.
  for (const key of ['MARKETING_VERSION', 'CURRENT_PROJECT_VERSION']) {
    if (new RegExp(`^\\s*${key}\\s*=`, 'm').test(pbxproj)) {
      problems.push(
        `${IOS_PBXPROJ}: sets ${key}, which overrides ${IOS_VERSION_XCCONFIG}; remove it (Xcode's General tab writes it)`,
      );
    }
  }
  const releaseBase =
    /\/\* Release \*\/ = \{\s*isa = XCBuildConfiguration;\s*baseConfigurationReference = [0-9A-F]+ \/\* version\.xcconfig \*\/;\s*buildSettings = \{[^}]*INFOPLIST_FILE/;
  if (!releaseBase.test(pbxproj)) {
    problems.push(
      `${IOS_PBXPROJ}: the App target's Release configuration must be based on version.xcconfig`,
    );
  }
  return problems;
}

/** Every way the repo at `root` disagrees with one version source; empty when it agrees. */
export function checkVersions(root = REPO_ROOT) {
  const problems = [];
  const read = (rel) => readFileSync(join(root, rel), 'utf8');
  const version = JSON.parse(read('package.json')).version;
  const parsed = parseReleaseVersion(version);
  if (parsed.error) problems.push(`package.json: ${parsed.error}`);

  const tauriConf = 'apps/desktop/src-tauri/tauri.conf.json';
  const tauriVersion = JSON.parse(read(tauriConf)).version;
  if (tauriVersion !== TAURI_VERSION_REF) {
    problems.push(
      `${tauriConf}: "version" is ${JSON.stringify(tauriVersion)}; set it to "${TAURI_VERSION_REF}" so the desktop app follows the root package.json`,
    );
  }

  const gradleFile = 'apps/mobile/android/app/build.gradle';
  const gradle = read(gradleFile);
  if (!gradle.includes(`rootProject.file('${TAURI_VERSION_REF}')`)) {
    problems.push(
      `${gradleFile}: must read the version from rootProject.file('${TAURI_VERSION_REF}')`,
    );
  }
  const gradleLines = new Set(gradle.split(/\r?\n/).map((line) => line.trim()));
  if (!gradleLines.has('versionName appVersionName')) {
    problems.push(
      `${gradleFile}: versionName must be appVersionName (read from the root package.json)`,
    );
  }
  if (!gradleLines.has('versionCode appVersionCode(appVersionName)')) {
    problems.push(`${gradleFile}: versionCode must be appVersionCode(appVersionName)`);
  }
  if (!gradleLines.has(`return ${GRADLE_VERSION_CODE_FORMULA}`)) {
    problems.push(
      `${gradleFile}: the versionCode formula must stay "${GRADLE_VERSION_CODE_FORMULA}" (as in scripts/check-versions.mjs)`,
    );
  }
  problems.push(...checkIos(read, version, !parsed.error));
  return { version, problems };
}

/** Rewrites version.xcconfig from the root version; returns the version. Throws if it can't ship. */
export function writeIosVersion(root = REPO_ROOT) {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  writeFileSync(join(root, IOS_VERSION_XCCONFIG), iosVersionXcconfig(version));
  return version;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    const written = writeIosVersion();
    console.log(`Wrote ${IOS_VERSION_XCCONFIG} for version ${written}.`);
  }
  const { version, problems } = checkVersions();
  if (problems.length > 0) {
    console.error(`Version ${version}: the shells don't follow the root package.json:`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exitCode = 1;
  } else {
    console.log(`Version ${version} (Android versionCode ${androidVersionCode(version)}): OK.`);
  }
}
