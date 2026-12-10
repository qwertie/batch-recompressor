/** Formats source, target, and output sizes consistently across the file views. */
export function fmtSize(bytes: number): string {
  if (bytes >= 1 << 30) {
    return (bytes / (1 << 30)).toFixed(2) + ' GB';
  }
  return (bytes / (1 << 20)).toFixed(1) + ' MB';
}
