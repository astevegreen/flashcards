/** The Settings sections, in page order. */
export const SETTINGS_SECTIONS = [
  {
    id: 'study',
    title: 'Study',
    hint: 'Reminders, ratings, gestures, drawing, folders and presets',
  },
  { id: 'appearance', title: 'Appearance', hint: 'Card text size and theme' },
  { id: 'sync', title: 'Sync & devices', hint: 'Cloud sync across devices and linked files' },
  { id: 'languages', title: 'Languages & audio', hint: 'Languages, audio, offline dictionaries' },
  { id: 'data', title: 'Your data', hint: 'Backups, import and export' },
  { id: 'advanced', title: 'Advanced', hint: 'Advanced features and collection check' },
  {
    id: 'about',
    title: 'About & legal',
    hint: 'Licence, device & data, sunset promise, data licences',
  },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

export const SETTINGS_JUMP = 'flash:settings:jump';

/**
 * Asks Settings to open and scroll to a section: now when it is on screen, otherwise when it next
 * mounts. AppShell's sync badge imports it, so this file and SETTINGS_SECTIONS load with the
 * study screen (§8): keep both small.
 */
export function requestSettingsSection(id: SettingsSectionId): void {
  try {
    globalThis.sessionStorage?.setItem(SETTINGS_JUMP, id);
  } catch {
    // Blocked storage: the section just stays closed.
  }
  globalThis.dispatchEvent?.(new Event(SETTINGS_JUMP));
}

export function pendingSettingsSection(): SettingsSectionId | undefined {
  try {
    const stored = globalThis.sessionStorage?.getItem(SETTINGS_JUMP);
    return SETTINGS_SECTIONS.find((s) => s.id === stored)?.id;
  } catch {
    return undefined;
  }
}

export function clearPendingSettingsSection(): void {
  try {
    globalThis.sessionStorage?.removeItem(SETTINGS_JUMP);
  } catch {
    // Nothing was stored.
  }
}
