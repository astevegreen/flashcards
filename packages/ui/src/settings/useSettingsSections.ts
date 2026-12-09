import { useCallback, useEffect, useState } from 'react';
import {
  clearPendingSettingsSection,
  pendingSettingsSection,
  SETTINGS_JUMP,
  SETTINGS_SECTIONS,
  type SettingsSectionId,
} from './sectionRequest.ts';

/** Which sections this device left open or closed (not synced). */
export const SETTINGS_SECTIONS_KEY = 'flash:settings:sections';

type Choices = Partial<Record<SettingsSectionId, boolean>>;

/** The remembered choices, plus a section another screen asked for. */
function initialChoices(): Choices {
  const choices: Choices = {};
  try {
    const raw: unknown = JSON.parse(
      globalThis.localStorage?.getItem(SETTINGS_SECTIONS_KEY) ?? '{}',
    );
    for (const { id } of SETTINGS_SECTIONS) {
      const value = (raw as Record<string, unknown> | null)?.[id];
      if (typeof value === 'boolean') choices[id] = value;
    }
  } catch {
    // Unreadable: start from the defaults.
  }
  const asked = pendingSettingsSection();
  if (asked) choices[asked] = true;
  return choices;
}

export interface SettingsSections {
  isOpen: (id: SettingsSectionId) => boolean;
  toggle: (id: SettingsSectionId) => void;
  /** Opens a section, scrolls to it and focuses its header. */
  jumpTo: (id: SettingsSectionId) => void;
}

/**
 * Open/closed state of the Settings sections: Study starts open, the rest closed, and the user's
 * choice is remembered on this device. `syncNeedsAttention` opens Sync & devices without changing
 * what is remembered, so a sign-in or collection question is never hidden.
 */
export function useSettingsSections(syncNeedsAttention: boolean): SettingsSections {
  const [choices, setChoices] = useState(initialChoices);
  const [forced, setForced] = useState<SettingsSectionId | undefined>(
    syncNeedsAttention ? 'sync' : undefined,
  );
  // Only an explicit request scrolls and moves focus; attention just opens the section.
  const [target, setTarget] = useState<{ id: SettingsSectionId } | undefined>(() => {
    const id = pendingSettingsSection();
    return id ? { id } : undefined;
  });

  // Attention opens the section in the same render, without scrolling.
  const [seenAttention, setSeenAttention] = useState(syncNeedsAttention);
  if (seenAttention !== syncNeedsAttention) {
    setSeenAttention(syncNeedsAttention);
    if (syncNeedsAttention) setForced('sync');
  }

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(SETTINGS_SECTIONS_KEY, JSON.stringify(choices));
    } catch {
      // Blocked or full storage: the choice lasts until Settings closes.
    }
  }, [choices]);

  const set = useCallback((id: SettingsSectionId, open: boolean) => {
    setForced((current) => (current === id ? undefined : current));
    setChoices((current) => ({ ...current, [id]: open }));
  }, []);

  const jumpTo = useCallback(
    (id: SettingsSectionId) => {
      set(id, true);
      setTarget({ id });
    },
    [set],
  );

  // A request made while Settings is already on screen (a banner's button).
  useEffect(() => {
    const onJump = () => {
      const id = pendingSettingsSection();
      if (id) jumpTo(id);
    };
    globalThis.addEventListener(SETTINGS_JUMP, onJump);
    return () => globalThis.removeEventListener(SETTINGS_JUMP, onJump);
  }, [jumpTo]);

  useEffect(() => {
    if (!target) return;
    clearPendingSettingsSection();
    const section = document.getElementById(`settings-${target.id}`);
    section?.querySelector('button')?.focus({ preventScroll: true });
    section?.scrollIntoView?.({ block: 'start' });
  }, [target]);

  const isOpen = (id: SettingsSectionId) => forced === id || (choices[id] ?? id === 'study');

  return { isOpen, toggle: (id) => set(id, !isOpen(id)), jumpTo };
}
