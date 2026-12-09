import { useState } from 'react';
import { readHideRatingButtons } from './hideRatingButtons.ts';
import { storeHideRatingButtons } from './hideRatingButtonsStore.ts';

/** Settings toggle that hides the Study rating buttons (kept on this device only). */
export function HideRatingButtonsSetting() {
  const [hide, setHide] = useState(readHideRatingButtons);
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <div className="min-w-0">
        <div className="font-medium">Hide rating buttons</div>
        <div className="text-xs text-[var(--muted)]">
          Rate with swipes or the number keys instead of Again / Good / Easy buttons. A “Show
          ratings” link stays for when you need them. Saved on this device only.
        </div>
      </div>
      <input
        type="checkbox"
        data-testid="hide-rating-buttons-toggle"
        checked={hide}
        onChange={(e) => {
          storeHideRatingButtons(e.target.checked);
          setHide(e.target.checked);
        }}
        className="h-4 w-4"
      />
    </label>
  );
}
