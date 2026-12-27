/** Whether the app runs inside the Capacitor or Tauri shell rather than in a browser. */
export function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    __TAURI_INTERNALS__?: unknown;
  };
  return w.Capacitor?.isNativePlatform?.() === true || w.__TAURI_INTERNALS__ !== undefined;
}
