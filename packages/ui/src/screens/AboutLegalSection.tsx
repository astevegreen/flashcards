import { getTotalAppliedEventCount } from '@flash/core';
import type { InstalledPackInfo } from '@flash/platform';
import { Suspense } from 'react';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { SettingsSection } from '../settings/SettingsSection.tsx';
import type { SettingsSections } from '../settings/useSettingsSections.ts';
import { useApp } from '../state/AppContext.tsx';

const LazyAboutLicensesCard = lazyWithRetry(() =>
  import('../packs/AboutLicensesCard.tsx').then((m) => ({ default: m.AboutLicensesCard })),
);
const LazySunsetPromise = lazyWithRetry(() =>
  import('../packs/UnlockAndSunsetCard.tsx').then((m) => ({ default: m.SunsetPromise })),
);

/**
 * Settings' last section: the informational, not-really-a-setting content (sunset promise, data
 * licences and attributions, device ID), not loaded until asked for.
 */
export function AboutLegalSection({
  installedPacks,
  sections,
}: Readonly<{ installedPacks: InstalledPackInfo[]; sections: SettingsSections }>) {
  const { platform, state, meta } = useApp();
  return (
    <SettingsSection
      id="about"
      sections={sections}
      testId="about-legal"
      toggleTestId="about-legal-toggle"
      unmountClosed
    >
      <Suspense fallback={null}>
        <LazySunsetPromise />
      </Suspense>
      <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="text-sm font-semibold">Device</h3>
        <div className="text-xs text-[var(--muted)]">
          Device ID:{' '}
          <code data-testid="device-id-value" className="font-mono text-[var(--fg)]">
            {meta?.deviceId ?? platform.deviceId}
          </code>{' '}
          · Events stored:{' '}
          <strong className="text-[var(--fg)]">{getTotalAppliedEventCount(state)}</strong>
        </div>
      </div>
      <Suspense fallback={null}>
        <LazyAboutLicensesCard installedPacks={installedPacks} />
      </Suspense>
    </SettingsSection>
  );
}
