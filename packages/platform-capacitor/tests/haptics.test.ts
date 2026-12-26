import { ImpactStyle, NotificationType } from '@capacitor/haptics';
import { describe, expect, it, vi } from 'vitest';
import { createCapacitorHaptics, type CapacitorHapticsPlugin } from '../src/native/haptics.ts';

describe('createCapacitorHaptics', () => {
  it('maps each study haptic cue to the expected native Capacitor call', () => {
    const impact = vi.fn<CapacitorHapticsPlugin['impact']>(() => Promise.resolve());
    const notification = vi.fn<CapacitorHapticsPlugin['notification']>(() => Promise.resolve());
    const selectionChanged = vi.fn<CapacitorHapticsPlugin['selectionChanged']>(() =>
      Promise.resolve(),
    );
    const haptics = createCapacitorHaptics({ impact, notification, selectionChanged });

    haptics.trigger('flip');
    haptics.trigger('rate');
    haptics.trigger('swipe_detent');
    haptics.trigger('correct');
    haptics.trigger('wrong');
    haptics.trigger('session_complete');

    expect(impact).toHaveBeenCalledTimes(2);
    expect(impact).toHaveBeenNthCalledWith(1, { style: ImpactStyle.Light });
    expect(impact).toHaveBeenNthCalledWith(2, { style: ImpactStyle.Light });
    expect(selectionChanged).toHaveBeenCalledTimes(1);
    expect(notification).toHaveBeenCalledTimes(3);
    expect(notification).toHaveBeenNthCalledWith(1, { type: NotificationType.Success });
    expect(notification).toHaveBeenNthCalledWith(2, { type: NotificationType.Warning });
    expect(notification).toHaveBeenNthCalledWith(3, { type: NotificationType.Success });
  });

  it('swallows plugin rejections so haptics never disrupt the study loop', async () => {
    const failingPlugin: CapacitorHapticsPlugin = {
      impact: () => Promise.reject(new Error('no vibrator')),
      notification: () => Promise.reject(new Error('no vibrator')),
      selectionChanged: () => Promise.reject(new Error('no vibrator')),
    };
    const haptics = createCapacitorHaptics(failingPlugin);

    expect(() => {
      haptics.trigger('flip');
      haptics.trigger('swipe_detent');
      haptics.trigger('correct');
      haptics.trigger('wrong');
      haptics.trigger('session_complete');
    }).not.toThrow();

    await new Promise((r) => setTimeout(r, 0));
  });
});
