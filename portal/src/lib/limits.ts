// How a setting's value is shown (the classic web/limits.js shown()): the unit and the whole-number rule come from the server's row.
import { day, num, usd } from './format';
import { S } from './strings';

export type ShownRow = { kind: string; value: unknown; unit?: string | null };

export function shown(row: ShownRow) {
  if (row.kind === 'switch') return row.value ? S.student.limits.on : S.student.limits.off;
  if (row.kind === 'date') return day(row.value as number);
  if (row.value === null || row.value === undefined) return '—';
  if (row.unit === 'usd') return usd(row.value);
  if (row.kind === 'number') return num(row.value);
  return String(row.value);
}
