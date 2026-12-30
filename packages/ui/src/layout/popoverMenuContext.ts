import { createContext } from 'react';

/** For content placed inside a `PopoverMenu`. */
export interface PopoverMenuControl {
  /** Goes up each time the menu closes, so content can start closed on the next opening. */
  visit: number;
  close: () => void;
}

export const PopoverMenuContext = createContext<PopoverMenuControl>({ visit: 0, close: () => {} });
