// How long ago the loaded findings were imported, so that a stale copy is obvious in the panel.
// The time comes from the findings file, which anyone could have edited: nothing here trusts it.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The `importedAt` a findings file records, or null when it is missing or not a usable time. */
export function parseImportedAt(value: unknown): Date | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time) : null;
}

const plural = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'} ago`;

/** "imported 3 days ago", rounded down the way people say it. */
export function importedAgo(when: Date, now: Date): string {
  // A time in the future (another machine's clock, or an edited file) reads as "just now"
  // rather than as a negative age.
  const age = Math.max(0, now.getTime() - when.getTime());
  if (age < MINUTE) return 'imported just now';
  if (age < HOUR) return `imported ${plural(Math.floor(age / MINUTE), 'minute')}`;
  if (age < DAY) return `imported ${plural(Math.floor(age / HOUR), 'hour')}`;
  const days = Math.floor(age / DAY);
  if (days === 1) return 'imported yesterday';
  if (days < 14) return `imported ${days} days ago`;
  if (days < 60) return `imported ${plural(Math.floor(days / 7), 'week')}`;
  if (days < 730) return `imported ${plural(Math.floor(days / 30), 'month')}`;
  return `imported ${plural(Math.floor(days / 365), 'year')}`;
}
