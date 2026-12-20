// Pieces the Settings areas share: who made a change, in words; a grid of numbers; and a loaded value with its states.
import type { ReactNode } from 'react';
import { Kpi } from '@/components/charts/ChartCard';
import { Empty, Loading } from '@/components/ui/states';
import { S } from '@/lib/strings';

/** "teacher" and "admin:<e-mail>" as stored, in today's words (the classic common.js byLabel). */
export function byLabel(by?: string) {
  if (!by) return '';
  if (by === 'teacher' || by.startsWith('teacher:')) return S.app.owner;
  if (by.startsWith('admin:')) return `${S.app.admin} ${by.slice(6)}`;
  if (by === 'student') return S.areas.user;
  if (by.startsWith('student:')) return `${S.areas.user} ${by.slice(8)}`;
  return by;
}

export const Tiles = ({ items }: { items: [string, ReactNode, ReactNode?][] }) => (
  <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">{items.map(([label, value, sub]) => <Kpi key={label} label={label} value={value} sub={sub} />)}</section>
);

/** Loading, a failure, "not set up here", or the area itself. */
export function Area<T>({ data, failed, off, children }: { data: T | undefined; failed?: string; off?: string | false; children: (d: T) => ReactNode }) {
  if (failed) return <Empty title={failed} />;
  if (data === undefined) return <Loading />;
  if (off) return <Empty title={off} />;
  return <>{children(data)}</>;
}

export const pct = (spend: number, cap: number) => (cap > 0 ? Math.min(999, Math.round((spend / cap) * 100)) : 0);
