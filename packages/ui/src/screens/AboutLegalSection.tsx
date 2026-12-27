import { getTotalAppliedEventCount } from '@flash/core';
import type { InstalledPackInfo } from '@flash/platform';
import { Suspense, type ReactNode } from 'react';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { SettingsSection } from '../settings/SettingsSection.tsx';
import type { SettingsSections } from '../settings/useSettingsSections.ts';
import { useApp } from '../state/AppContext.tsx';

const LazyAboutLicensesCard = lazyWithRetry(() =>
  import('../packs/AboutLicensesCard.tsx').then((m) => ({ default: m.AboutLicensesCard })),
);
const LazyUnlockAndSunsetCard = lazyWithRetry(() =>
  import('../packs/UnlockAndSunsetCard.tsx').then((m) => ({ default: m.UnlockAndSunsetCard })),
);
const LazySunsetPromise = lazyWithRetry(() =>
  import('../packs/UnlockAndSunsetCard.tsx').then((m) => ({ default: m.SunsetPromise })),
);
const LazyUpdatesCard = lazyWithRetry(() =>
  import('../settings/UpdatesCard.tsx').then((m) => ({ default: m.UpdatesCard })),
);

/**
 * Settings' last section: version and updates, licence, device & data actions, sunset promise, data licences and
 * attributions, and device ID, not loaded until asked for.
 */
export function AboutLegalSection({
  installedPacks,
  sections,
  deviceCard,
}: Readonly<{
  installedPacks: InstalledPackInfo[];
  sections: SettingsSections;
  deviceCard?: ReactNode;
}>) {
  const { platform, state, meta } = useApp();
  return (
    <SettingsSection
      id="about"
      sections={sections}
      testId="about-legal"
      toggleTestId="about-legal-toggle"
      unmountClosed
    >
      {platform.appUpdates && (
        <Suspense fallback={null}>
          <LazyUpdatesCard updates={platform.appUpdates} />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <LazyUnlockAndSunsetCard />
      </Suspense>
      {deviceCard}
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
          · Saved changes:{' '}
          <strong className="text-[var(--fg)]">{getTotalAppliedEventCount(state)}</strong>
        </div>
      </div>
      <Suspense fallback={null}>
        <LazyAboutLicensesCard installedPacks={installedPacks} />
      </Suspense>
    </SettingsSection>
  );
}
