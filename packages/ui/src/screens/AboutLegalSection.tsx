import { getTotalAppliedEventCount } from '@flash/core';
import type { InstalledPackInfo } from '@flash/platform';
import { Suspense, useState } from 'react';
import { lazyWithRetry } from '../lazy/lazyWithRetry.tsx';
import { useApp } from '../state/AppContext.tsx';

const LazyAboutLicensesCard = lazyWithRetry(() =>
  import('../packs/AboutLicensesCard.tsx').then((m) => ({ default: m.AboutLicensesCard })),
);
const LazySunsetPromise = lazyWithRetry(() =>
  import('../packs/UnlockAndSunsetCard.tsx').then((m) => ({ default: m.SunsetPromise })),
);

/**
 * Settings' last section: the informational, not-really-a-setting content (sunset promise, data
 * licences and attributions, device ID), collapsed until asked for.
 */
export function AboutLegalSection({
  installedPacks,
}: Readonly<{ installedPacks: InstalledPackInfo[] }>) {
  const { platform, state, meta } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <section data-testid="about-legal" className="flex flex-col gap-3">
      <button
        type="button"
        data-testid="about-legal-toggle"
        aria-expanded={open}
        aria-controls="about-legal-body"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left text-sm font-semibold hover:bg-[var(--surface-2)]"
      >
        <span>
          About &amp; legal{' '}
          <span className="block text-xs font-normal text-[var(--muted)]">
            Sunset promise, data licences, device ID
          </span>
        </span>
        <span aria-hidden="true">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div id="about-legal-body" className="flex flex-col gap-4">
          <Suspense fallback={null}>
            <LazySunsetPromise />
          </Suspense>
          <div className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <h2 className="text-sm font-semibold">Device</h2>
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
        </div>
      )}
    </section>
  );
}
