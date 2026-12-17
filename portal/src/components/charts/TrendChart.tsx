// A small area chart of one number per day (Recharts). Greys only; the axis shows a few dates, the tooltip the exact day and count.
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dayShort, num } from '@/lib/format';

const toDate = (key: string) => new Date(`${key}T12:00:00`);

export function TrendChart({ points, height = 180, unit = '' }: { points: { day: string; count: number }[]; height?: number; unit?: string }) {
  return (
    <div className="w-full" style={{ height }}>{/* inline-style-ok: the chart's height is a prop */}
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart accessibilityLayer={false} data={points} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
          <defs>
            <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.25} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--ui-border)" strokeDasharray="3 3" />
          <XAxis dataKey="day" tickFormatter={(k: string) => dayShort(toDate(k))} tick={{ fontSize: 11, fill: 'var(--ui-text-muted)' }} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--ui-text-muted)' }} tickLine={false} axisLine={false} width={40} />
          <Tooltip
            cursor={{ stroke: 'var(--ui-border)' }}
            contentStyle={{ background: 'var(--ui-surface)', border: '1px solid var(--ui-border)', borderRadius: 8, fontSize: 12, color: 'var(--ui-text)' }}
            labelFormatter={(k) => dayShort(toDate(String(k)))}
            formatter={(v) => [`${num(v)}${unit}`, '']}
            separator=""
          />
          <Area type="monotone" dataKey="count" stroke="var(--chart-1)" strokeWidth={2} fill="url(#trend-fill)" isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
