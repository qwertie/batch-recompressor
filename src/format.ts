/** Formats source, target, and output sizes consistently across the file views. */
export function fmtSize(bytes: number): string {
  if (bytes >= 1 << 30) {
    return (bytes / (1 << 30)).toFixed(2) + ' GB';
  }
  return (bytes / (1 << 20)).toFixed(1) + ' MB';
}

/** Formats elapsed and estimated queue time in hours, minutes, and seconds. */
export function fmtDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return (hours > 0 ? `${hours}h ` : '')
    + (hours > 0 || minutes > 0 ? `${minutes}m ` : '') + `${seconds % 60}s`;
}
