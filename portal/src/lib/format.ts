// Numbers and dates in Indian formats (decision S20): 1,23,456 and 16 Dec 2026, 3:45 pm. One place, so Hindi can come later.
import { formatDistanceToNowStrict } from 'date-fns';

export const LOCALE = 'en-IN';

const numberFormat = new Intl.NumberFormat(LOCALE);
const compactFormat = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const shortDayFormat = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });

/** Seconds since 1970 (the platform's times) or a Date. */
type When = number | Date | null | undefined;
const toDate = (when: When) => (when instanceof Date ? when : new Date(Number(when || 0) * 1000));

export const num = (n: unknown) => numberFormat.format(Number(n) || 0);
export const compact = (n: unknown) => compactFormat.format(Number(n) || 0);
export const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '0%');
export const day = (when: When) => (when ? dateFormat.format(toDate(when)) : '');
export const dayShort = (when: When) => (when ? shortDayFormat.format(toDate(when)) : '');
export const dateTime = (when: When) => (when ? dateTimeFormat.format(toDate(when)) : '');
export const ago = (when: When) => (when ? `${formatDistanceToNowStrict(toDate(when))} ago` : '');
export const inTime = (when: When) => (when ? `in ${formatDistanceToNowStrict(toDate(when))}` : '');
export const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Dollars for small AI amounts, as the classic pages show them: $0.25, $0.0123, $12.50. */
export function usd(n: unknown) {
  const value = Number(n) || 0;
  if (value === 0) return '$0.00';
  const text = value >= 1 ? value.toFixed(2) : value.toFixed(4).replace(/0+$/, '').replace(/(\.\d)$/, '$10');
  return `$${text === '0.' || text === '0.0' ? '0.0001' : text}`;
}

/** Bytes as KB, MB, GB. */
export function bytes(n: unknown) {
  let value = Number(n) || 0;
  for (const unit of ['B', 'KB', 'MB', 'GB']) {
    if (value < 1024 || unit === 'GB') return `${unit === 'B' ? value : value.toFixed(1)} ${unit}`;
    value /= 1024;
  }
  return '';
}

/** A day key YYYY-MM-DD in the viewer's own time zone, for grouping by day. */
export function dayKey(when: When) {
  const d = toDate(when);
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return parts;
}
