// One version source (root package.json): the shells follow it, and it maps to a valid Android
// versionCode that rises with semver order.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  androidVersionCode,
  checkVersions,
  iosVersionXcconfig,
  parseReleaseVersion,
  PLAY_MAX_VERSION_CODE,
  REPO_ROOT,
} from '../check-versions.mjs';

const FILES = [
  'package.json',
  'apps/desktop/src-tauri/tauri.conf.json',
  'apps/mobile/android/app/build.gradle',
  'apps/mobile/ios/version.xcconfig',
  'apps/mobile/ios/debug.xcconfig',
  'apps/mobile/ios/App/App.xcodeproj/project.pbxproj',
];

describe('one version source', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'versions-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('the repo agrees: Tauri, Android and iOS read the root package.json', () => {
    const { version, problems } = checkVersions();
    expect(problems).toEqual([]);
    expect(version).toBe(JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).version);
  });

  let n = 0;
  /** A copy of the version files with `edit(rel, text)` applied. */
  function copyWith(edit) {
    const root = join(tmp, String(n++));
    for (const rel of FILES) {
      cpSync(join(REPO_ROOT, rel), join(root, rel), { recursive: true });
      writeFileSync(join(root, rel), edit(rel, readFileSync(join(root, rel), 'utf8')));
    }
    return root;
  }

  it('fails when Tauri hard-codes a version again', () => {
    const root = copyWith((rel, text) =>
      rel.endsWith('tauri.conf.json') ? text.replace('"../../../package.json"', '"0.1.0"') : text,
    );
    expect(checkVersions(root).problems).toEqual([
      expect.stringContaining('tauri.conf.json: "version" is "0.1.0"'),
    ]);
  });

  it('fails when Gradle hard-codes versionName or versionCode again', () => {
    const root = copyWith((rel, text) =>
      rel.endsWith('build.gradle')
        ? text
            .replace('versionCode appVersionCode(appVersionName)', 'versionCode 1')
            .replace('versionName appVersionName', 'versionName "1.0"')
        : text,
    );
    const problems = checkVersions(root).problems;
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toMatch(/versionName must be/);
    expect(problems.join('\n')).toMatch(/versionCode must be/);
  });

  it('fails when the Gradle formula drifts from this one', () => {
    const root = copyWith((rel, text) =>
      rel.endsWith('build.gradle') ? text.replaceAll('patch * 100 + 99', 'patch * 100') : text,
    );
    expect(checkVersions(root).problems).toEqual([expect.stringContaining('formula')]);
  });

  it('fails when root is bumped without rewriting the iOS version.xcconfig', () => {
    const root = copyWith((rel, text) =>
      rel === 'package.json' ? text.replace(/"version": "[^"]+"/, '"version": "9.8.7"') : text,
    );
    expect(checkVersions(root).problems).toEqual([
      expect.stringContaining('version.xcconfig: does not match the root version 9.8.7'),
    ]);
  });

  it('the iOS xcconfig carries the version, and the Android versionCode as build number', () => {
    expect(iosVersionXcconfig('1.2.3')).toContain('MARKETING_VERSION = 1.2.3\n');
    expect(iosVersionXcconfig('1.2.3')).toContain('CURRENT_PROJECT_VERSION = 1020399\n');
  });

  it('fails when the Xcode project sets the version itself again', () => {
    const root = copyWith((rel, text) =>
      rel.endsWith('project.pbxproj')
        ? text.replace(
            'INFOPLIST_FILE = App/Info.plist;',
            'INFOPLIST_FILE = App/Info.plist;\n\t\t\t\tMARKETING_VERSION = 1.0;\n\t\t\t\tCURRENT_PROJECT_VERSION = 1;',
          )
        : text,
    );
    const problems = checkVersions(root).problems;
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toMatch(/sets MARKETING_VERSION/);
    expect(problems.join('\n')).toMatch(/sets CURRENT_PROJECT_VERSION/);
  });

  it('fails when the iOS configurations stop reading version.xcconfig', () => {
    const root = copyWith((rel, text) => {
      if (rel.endsWith('debug.xcconfig')) return text.replace('#include "version.xcconfig"', '');
      if (rel.endsWith('project.pbxproj')) {
        return text.replace(
          /\tbaseConfigurationReference = \w+ \/\* version\.xcconfig \*\/;\n/,
          '',
        );
      }
      return text;
    });
    const problems = checkVersions(root).problems;
    expect(problems).toHaveLength(2);
    expect(problems.join('\n')).toMatch(/debug\.xcconfig: must #include/);
    expect(problems.join('\n')).toMatch(/Release configuration must be based on version\.xcconfig/);
  });

  it('fails when root holds a version the scheme cannot ship', () => {
    const root = copyWith((rel, text) =>
      rel === 'package.json' ? text.replace(/"version": "[^"]+"/, '"version": "1.0.0-rc.1"') : text,
    );
    expect(checkVersions(root).problems).toEqual([
      expect.stringContaining('must be MAJOR.MINOR.PATCH'),
    ]);
  });
});

describe('Android versionCode', () => {
  it('maps known versions', () => {
    expect(androidVersionCode('0.1.0')).toBe(10_099);
    expect(androidVersionCode('1.0.0')).toBe(1_000_099);
    expect(androidVersionCode('1.2.3')).toBe(1_020_399);
  });

  it('rises strictly with semver order and stays under the Play cap', () => {
    const ordered = [
      '0.0.0',
      '0.0.1',
      '0.0.99',
      '0.1.0',
      '0.99.99',
      '1.0.0',
      '1.0.1',
      '1.1.0',
      '2.0.0',
      '255.99.99',
    ];
    const codes = ordered.map(androidVersionCode);
    for (let i = 1; i < codes.length; i++) expect(codes[i]).toBeGreaterThan(codes[i - 1]);
    for (const code of codes) expect(code).toBeLessThan(PLAY_MAX_VERSION_CODE);
    expect(codes[0]).toBeGreaterThan(1); // above the old hard-coded versionCode 1
  });

  it('refuses versions past the scheme or the MSI limits', () => {
    for (const v of ['1.100.0', '1.0.100', '256.0.0', '1.0', '1.0.0-rc.1', 'v1.0.0']) {
      expect(parseReleaseVersion(v).error, v).toBeDefined();
      expect(() => androidVersionCode(v), v).toThrow();
    }
  });
});
