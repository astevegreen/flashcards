import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import type { HapticFeedbackKind, HapticsFeedback } from '@flash/platform';

/** Minimal subset of `@capacitor/haptics` used by the study loop (injectable for tests). */
export interface CapacitorHapticsPlugin {
  impact(options: { style: ImpactStyle }): Promise<void>;
  notification(options: { type: NotificationType }): Promise<void>;
  selectionChanged(): Promise<void>;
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
      let pending: Promise<void>;
      switch (kind) {
        case 'flip':
        case 'rate':
          pending = plugin.impact({ style: ImpactStyle.Light });
          break;
        case 'swipe_detent':
          pending = plugin.selectionChanged();
          break;
        case 'correct':
        case 'session_complete':
          pending = plugin.notification({ type: NotificationType.Success });
          break;
        case 'wrong':
          pending = plugin.notification({ type: NotificationType.Warning });
          break;
      }
      void pending.catch(() => undefined);
    },
  };
}
