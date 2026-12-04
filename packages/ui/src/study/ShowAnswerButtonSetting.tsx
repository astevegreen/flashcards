import { useState } from 'react';
import { readShowAnswerButton, storeShowAnswerButton } from './showAnswerButton.ts';

/** Settings toggle for the Study "Show Answer" button (kept on this device only). */
export function ShowAnswerButtonSetting() {
  const [show, setShow] = useState(readShowAnswerButton);
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <div className="min-w-0">
        <div className="font-medium">Show Answer button</div>
        <div className="text-xs text-[var(--muted)]">
          A button under the card that reveals the answer. Tapping the card or pressing Space works
          either way. Saved on this device only.
        </div>
      </div>
      <input
        type="checkbox"
        data-testid="show-answer-button-toggle"
        checked={show}
        onChange={(e) => {
          storeShowAnswerButton(e.target.checked);
          setShow(e.target.checked);
        }}
        className="h-4 w-4"
      />
    </label>
  );
}
