import { SUPPORTED_LANGUAGES } from '@flash/core';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAdvancedFeatures } from '../library/advancedFeatures.ts';
import { languageName } from '../library/languageName.ts';
import {
  loadReminderConfig,
  onReminderConfigChange,
  type StudyReminderConfig,
} from '../reminders/reminderConfig.ts';
import { useApp } from '../state/AppContext.tsx';
import { useSyncState } from '../state/syncStateStore.ts';
import { useActiveLanguages } from '../state/useActiveLanguages.ts';
import { readCardTextSize } from '../study/cardTextSize.ts';
import { readCustomThemes, readThemeId } from '../theme/theme.ts';
import { LANGUAGE_LABELS } from './languageLabels.ts';
import type { SettingsSectionId } from './sectionRequest.ts';
import {
  appearanceValue,
  backupValue,
  languagesValue,
  studyValue,
  syncValue,
  voiceLabel,
} from './sectionValues.ts';
import { useSyncNeedsAttention } from './useSyncNeedsAttention.ts';

/** The time, refreshed each minute, for "5 min ago". */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function StudyValue() {
  const { platform, state } = useApp();
  const [reminder, setReminder] = useState<StudyReminderConfig>();
  useEffect(() => {
    let active = true;
    void loadReminderConfig(platform.storage).then((loaded) => {
      // A change made while this was loading is newer.
      if (active) setReminder((current) => current ?? loaded);
    });
    const stop = onReminderConfigChange(setReminder);
    return () => {
      active = false;
      stop();
    };
  }, [platform]);
  const { rating_button_mode, study_order } = state.preferences;
  return studyValue(rating_button_mode, study_order ?? 'deck', reminder);
}

/** Theme and card text size are both painted on `<html>`, after they are stored. */
function subscribeToDisplay(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributeFilter: ['data-theme', 'data-scheme', 'data-card-text'],
  });
  return () => observer.disconnect();
}

function readAppearance(): string {
  const customs = readCustomThemes();
  return appearanceValue(readThemeId(customs), customs, readCardTextSize());
}

function AppearanceValue() {
  return useSyncExternalStore(subscribeToDisplay, readAppearance);
}

function LanguagesValue() {
  const { audio, platform } = useApp();
  const { languages } = useActiveLanguages();
  const supported: readonly string[] = SUPPORTED_LANGUAGES;
  // The tick boxes' order, then any other language a deck has.
  const names = [
    ...supported.filter((code) => languages.includes(code)),
    ...languages.filter((code) => !supported.includes(code)),
  ].map((code) => LANGUAGE_LABELS[code]?.name ?? languageName(code));
  const voice = voiceLabel(
    audio.ttsConfigLoaded ? audio.ttsConfig : undefined,
    platform.deviceSpeech?.isAvailable(),
  );
  return languagesValue(names, voice);
}

function SyncValue() {
  const { text, attention } = syncValue(useSyncState(), useSyncNeedsAttention(), useMinuteClock());
  const tone = attention ? 'font-semibold text-amber-700 dark:text-amber-300' : undefined;
  return <span className={tone}>{text}</span>;
}

function BackupValue() {
  const { meta } = useApp();
  const now = useMinuteClock();
  return meta ? backupValue(meta.lastBackupAt, now) : null;
}

function AdvancedValue() {
  const [on] = useAdvancedFeatures();
  return on ? 'Advanced features on' : 'All off';
}

function AboutValue() {
  const version = useApp().platform.appUpdates?.version;
  return version ? `Version ${version}` : 'Licence, device and data';
}

const VALUES: Readonly<Record<SettingsSectionId, () => ReactNode>> = {
  study: StudyValue,
  appearance: AppearanceValue,
  languages: LanguagesValue,
  sync: SyncValue,
  data: BackupValue,
  advanced: AdvancedValue,
  about: AboutValue,
};

/** What a Settings section is set to now, for its row. */
export function SectionValue({ id }: Readonly<{ id: SettingsSectionId }>) {
  const Value = VALUES[id];
  return (
    <span
      data-testid={`settings-value-${id}`}
      className="block min-h-4 text-xs font-normal text-[var(--muted)]"
    >
      <Value />
    </span>
  );
}
