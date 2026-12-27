/** `flashcards-backup-YYYY-MM-DD.flashpkg`, dated by the device's own calendar day (not UTC). */
export function backupFileName(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `flashcards-backup-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.flashpkg`;
}
