/**
 * A linked-source row's last error. `role="alert"` so a screen reader announces it when a refresh
 * or scan leaves one, as the app's other error lines do.
 */
export function SourceRowError({ message }: Readonly<{ message: string | undefined }>) {
  if (!message) return null;
  return (
    <div role="alert" className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
      {message}
    </div>
  );
}
