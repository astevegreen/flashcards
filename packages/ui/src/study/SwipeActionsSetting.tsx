import { useState } from 'react';
import { readSwipeMapping, type SwipeAction } from './studyGestures.ts';
import {
  isDefaultSwipeMapping,
  resetSwipeMapping,
  storeSwipeMapping,
  SWIPE_ACTION_CHOICES,
  SWIPE_DIRECTIONS,
} from './swipeMappingStore.ts';

/** Settings › Study Preferences: what each swipe on a study card does (kept on this device only). */
export function SwipeActionsSetting() {
  const [mapping, setMapping] = useState(readSwipeMapping);
  return (
    <fieldset data-testid="swipe-actions-setting" className="flex flex-col gap-2 text-sm">
      <legend className="font-medium">Swipe actions</legend>
      <div className="text-xs text-[var(--muted)]">
        What happens when you swipe a card while studying. Hard only works with 4 rating buttons and
        Easy needs at least 3; otherwise they count as Good. Saved on this device only.
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {SWIPE_DIRECTIONS.map(({ value: direction, arrow, label }) => (
          <label key={direction} className="flex items-center justify-between gap-3">
            <span>
              <span aria-hidden="true">{arrow}</span> {label}
            </span>
            <select
              aria-label={label}
              data-testid={`swipe-action-${direction}`}
              value={mapping[direction]}
              onChange={(e) => {
                const next = { ...mapping, [direction]: e.target.value as SwipeAction };
                storeSwipeMapping(next);
                setMapping(next);
              }}
              className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm"
            >
              {SWIPE_ACTION_CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <button
        type="button"
        data-testid="swipe-actions-reset"
        disabled={isDefaultSwipeMapping(mapping)}
        onClick={() => setMapping(resetSwipeMapping())}
        className="self-start rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50"
      >
        Reset to default
      </button>
    </fieldset>
  );
}
