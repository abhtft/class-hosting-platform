// Insights (decision 8): numbers and charts from what the teacher side already loads (the project list) plus the AI answer summary
// the classic Traces tab uses. Pure helpers, so they are tested without a screen.
import { classUsage, capsText, percentOf } from '@web/usage.js';
import { api } from './api';
import { nowSeconds } from './format';
import { projectState, type ProjectState } from './projects';
import type { Token } from './teacher-data';

export { classUsage, capsText, percentOf };

export const STATE_ORDER: ProjectState[] = ['active', 'ending', 'expired', 'offline', 'revoked'];
export function stateCounts(tokens: Token[], now = nowSeconds()) {
  const c = Object.fromEntries(STATE_ORDER.map((s) => [s, 0])) as Record<ProjectState, number>;
  for (const t of tokens) c[projectState(t, now)] += 1;
  return STATE_ORDER.map((s) => ({ state: s, count: c[s] }));
}

/** How recently each project was deployed: this week, this month, earlier, never (only projects that are not revoked). */
export const RECENCY = ['week', 'month', 'older', 'never'] as const;
export function deployRecency(tokens: Token[], now = nowSeconds()) {
  const c = { week: 0, month: 0, older: 0, never: 0 };
  for (const t of tokens) {
    if (t.status === 'revoked') continue;
    const at = t.last_deploy_at;
    if (!at) c.never += 1;
    else if (now - at <= 7 * 86400) c.week += 1;
    else if (now - at <= 30 * 86400) c.month += 1;
    else c.older += 1;
  }
  return RECENCY.map((k) => ({ key: k, count: c[k] }));
}

export type TraceDay = { day: string; answers: number; refused: number; errors: number; tokens?: number; cost_micro?: number; llm_ms?: number };
/** The AI answer summary of the last days (oldest first for a chart). Missing when traces are not set up: null. */
export async function loadTraceDays(days = 14, signal?: AbortSignal): Promise<TraceDay[] | null> {
  try {
    const out = await api<{ days?: TraceDay[] }>(`/api/admin/traces/summary?days=${days}`, { role: 'teacher', signal });
    return [...(out.days ?? [])].sort((a, b) => a.day.localeCompare(b.day));
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return null;
  }
}
export function traceTotals(days: TraceDay[]) {
  const t = days.reduce((a, d) => ({ answers: a.answers + d.answers, refused: a.refused + d.refused, errors: a.errors + d.errors, cost: a.cost + (d.cost_micro ?? 0) }), { answers: 0, refused: 0, errors: 0, cost: 0 });
  return { ...t, costUsd: t.cost / 1e6 };
}
