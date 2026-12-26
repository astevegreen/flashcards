import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readPngDimensions(relPath) {
  const full = path.join(ROOT, relPath);
  expect(existsSync(full), `missing asset: ${relPath}`).toBe(true);
  const buf = readFileSync(full);
  expect(buf.length, `asset too small: ${relPath}`).toBeGreaterThanOrEqual(24);
  expect([...buf.subarray(0, 4)], `not a PNG signature: ${relPath}`).toEqual([
    0x89, 0x50, 0x4e, 0x47,
  ]);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('store assets and branding consistency', () => {
  it('ships valid PWA, Desktop, iOS, and Android icon dimensions', () => {
    const expectedPngs = [
      ['apps/web/public/icon-dark-192.png', 192, 192],
      ['apps/web/public/icon-dark-512.png', 512, 512],
      ['apps/web/public/apple-touch-icon.png', 180, 180],
      ['apps/web/public/favicon-light.png', 64, 64],
      ['apps/web/public/favicon-dark.png', 64, 64],
      ['apps/desktop/src-tauri/icons/32x32.png', 32, 32],
      ['apps/desktop/src-tauri/icons/64x64.png', 64, 64],
      ['apps/desktop/src-tauri/icons/128x128.png', 128, 128],
      ['apps/desktop/src-tauri/icons/128x128@2x.png', 256, 256],
      ['apps/desktop/src-tauri/icons/StoreLogo.png', 50, 50],
      ['apps/desktop/src-tauri/icons/Square44x44Logo.png', 44, 44],
      ['apps/desktop/src-tauri/icons/Square150x150Logo.png', 150, 150],
      ['apps/desktop/src-tauri/icons/Square310x310Logo.png', 310, 310],
      ['apps/mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024, 1024],
      [
        'apps/mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x-dark.png',
        1024,
        1024,
      ],
      ['apps/mobile/ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png', 2732, 2732],
    ];
    for (const [rel, width, height] of expectedPngs) {
      expect(readPngDimensions(rel), `unexpected dimensions for ${rel}`).toEqual({ width, height });
    }
    for (const binaryAsset of [
      'apps/desktop/src-tauri/icons/icon.ico',
      'apps/desktop/src-tauri/icons/icon.icns',
      'apps/web/public/splash-light.jpg',
      'apps/web/public/splash-dark.jpg',
    ]) {
      const full = path.join(ROOT, binaryAsset);
      expect(existsSync(full), `missing binary asset: ${binaryAsset}`).toBe(true);
      expect(readFileSync(full).length, `empty binary asset: ${binaryAsset}`).toBeGreaterThan(1024);
    }
  });

  it('configures Android adaptive icons and iOS asset catalog entries', () => {
    for (const xml of [
      'apps/mobile/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
      'apps/mobile/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml',
    ]) {
      const content = readFileSync(path.join(ROOT, xml), 'utf8');
      expect(content).toMatch(/<adaptive-icon/);
      expect(content).toMatch(/@color\/ic_launcher_background/);
      expect(content).toMatch(/@mipmap\/ic_launcher_foreground/);
    }
    const bgXml = readFileSync(
      path.join(ROOT, 'apps/mobile/android/app/src/main/res/values/ic_launcher_background.xml'),
      'utf8',
    );
    expect(bgXml).toMatch(/ic_launcher_background/);

    const iosIcons = JSON.parse(
      readFileSync(
        path.join(ROOT, 'apps/mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json'),
        'utf8',
      ),
    );
    expect(iosIcons.images).toHaveLength(2);
  });

  it('keeps the app brand consistent across PWA, mobile, desktop, and store listing docs', () => {
    const viteCfg = readFileSync(path.join(ROOT, 'apps/web/vite.config.ts'), 'utf8');
    const capCfg = readFileSync(path.join(ROOT, 'apps/mobile/capacitor.config.ts'), 'utf8');
    const androidStrings = readFileSync(
      path.join(ROOT, 'apps/mobile/android/app/src/main/res/values/strings.xml'),
      'utf8',
    );
    const tauriCfg = JSON.parse(
      readFileSync(path.join(ROOT, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'),
    );
    const storeDoc = readFileSync(path.join(ROOT, 'docs/store-listing-and-sunset.md'), 'utf8');

    expect(viteCfg).toMatch(/name:\s*'glōssa'/);
    expect(capCfg).toMatch(/appName:\s*'glōssa'/);
    expect(androidStrings).toMatch(/<string name="app_name">glōssa<\/string>/);
    expect(tauriCfg.productName).toBe('Glossa');
    expect(tauriCfg.app.windows[0]?.title).toMatch(/glōssa/);
    expect(storeDoc).toMatch(/glōssa/);
  });
});
