import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import type { HapticFeedbackKind, HapticsFeedback } from '@flash/platform';

/** Minimal subset of `@capacitor/haptics` used by the study loop (injectable for tests). */
export interface CapacitorHapticsPlugin {
  impact(options: { style: ImpactStyle }): Promise<void>;
  notification(options: { type: NotificationType }): Promise<void>;
  selectionChanged(): Promise<void>;
}

/** Async, so a plugin that throws at once rejects like one that fails later. */
async function play(plugin: CapacitorHapticsPlugin, kind: HapticFeedbackKind): Promise<void> {
  switch (kind) {
    case 'flip':
    case 'rate':
      return plugin.impact({ style: ImpactStyle.Light });
    case 'swipe_detent':
      return plugin.selectionChanged();
    case 'correct':
    case 'session_complete':
      return plugin.notification({ type: NotificationType.Success });
    case 'wrong':
      return plugin.notification({ type: NotificationType.Warning });
  }
}

/**
 * Tasteful native mobile haptics over `@capacitor/haptics`.
 *
 * Every cue is fire-and-forget and swallows errors so an unsupported device or missing vibrator
 * never blocks or throws inside the 16 ms optimistic study loop (§8).
 */
export function createCapacitorHaptics(plugin: CapacitorHapticsPlugin = Haptics): HapticsFeedback {
  return {
    trigger(kind: HapticFeedbackKind): void {
      play(plugin, kind).catch(() => undefined);
    },
  };
}
