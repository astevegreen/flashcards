// Native release settings no build here runs: the Android release-signing guard in build.gradle
// (only `preReleaseBuild` runs it) and the Capacitor config that leaves the Facebook SDK out
// (docs/native-shells.md "Android release" and the social-login notes).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import capacitorConfig from '../../apps/mobile/capacitor.config.ts';
import { REPO_ROOT } from '../check-versions.mjs';

const GRADLE_FILE = 'apps/mobile/android/app/build.gradle';

/** How build.gradle's release-signing guard is broken; empty when it is wired up. */
function releaseGuardProblems(gradle) {
  const problems = [];
  if (!/if \(keystorePropsFile\.isFile\(\) && !releaseSigningReady\) \{/.test(gradle)) {
    problems.push('a keystore.properties missing any signing value must set releaseSigningProblem');
  }
  if (
    !/else if \(releaseSigningReady && !rootProject\.file\(releaseStoreFile\)\.isFile\(\)\)/.test(
      gradle,
    )
  ) {
    problems.push('a keystore path that does not exist must set releaseSigningProblem');
  }
  for (const key of ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']) {
    if (!new RegExp(`^\\s*${key}\\s*:\\s*releaseSetting\\(`, 'm').test(gradle)) {
      problems.push(`releaseSettings must read ${key}`);
    }
  }
  const wired =
    /tasks\.matching \{ it\.name == 'preReleaseBuild' \}\.configureEach \{\s*doFirst \{\s*if \(releaseSigningProblem != null\) \{\s*throw new GradleException\(releaseSigningProblem\)/;
  if (!wired.test(gradle)) {
    problems.push('preReleaseBuild must throw releaseSigningProblem');
  }
  return problems;
}

describe('Android release-signing guard', () => {
  const gradle = readFileSync(join(REPO_ROOT, GRADLE_FILE), 'utf8').replace(/\r\n/g, '\n');

  it('build.gradle fails the release build on a partial keystore.properties or a missing keystore', () => {
    expect(releaseGuardProblems(gradle)).toEqual([]);
  });

  it('fails when the guard is no longer wired to preReleaseBuild', () => {
    const unwired = gradle.replace("it.name == 'preReleaseBuild'", "it.name == 'preDebugBuild'");
    expect(releaseGuardProblems(unwired)).toEqual([
      'preReleaseBuild must throw releaseSigningProblem',
    ]);
    const noThrow = gradle.replace('throw new GradleException(releaseSigningProblem)', '');
    expect(releaseGuardProblems(noThrow)).toEqual([
      'preReleaseBuild must throw releaseSigningProblem',
    ]);
  });

  it('fails when the partial-file check is dropped', () => {
    const dropped = gradle.replace(
      'if (keystorePropsFile.isFile() && !releaseSigningReady) {',
      'if (false) {',
    );
    expect(releaseGuardProblems(dropped)).toEqual([
      'a keystore.properties missing any signing value must set releaseSigningProblem',
    ]);
  });

  it('fails when a signing value stops being read', () => {
    const dropped = gradle
      .split('\n')
      .filter((line) => !line.trim().startsWith('keyPassword  : releaseSetting('))
      .join('\n');
    expect(releaseGuardProblems(dropped)).toEqual(['releaseSettings must read keyPassword']);
  });
});

describe('Capacitor config', () => {
  it('leaves the Facebook SDK out of the native builds (providers.facebook is false)', () => {
    expect(capacitorConfig.plugins?.SocialLogin?.providers?.facebook).toBe(false);
  });

  it('keeps Google sign-in on', () => {
    expect(capacitorConfig.plugins?.SocialLogin?.providers?.google).not.toBe(false);
    expect(capacitorConfig.plugins?.SocialLogin?.google).toBe(true);
  });
});
