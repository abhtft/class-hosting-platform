// The "All features" switch on a project's details (docs/MASTER_SWITCH.md): the feature switches the details show, in the order they are
// switched on, and running them one after another through the same routes as the single switches (so each keeps its own default caps).
import type { Token } from './teacher-data';

export type FeatureSwitch = { key: string; on: boolean; path: string; field: string; needs: string | null };
type Part = { available?: boolean; enabled?: boolean } | null | undefined;
const part = (t: Token, key: string) => t[key] as Part;

export function projectSwitches(t: Token): FeatureSwitch[] {
  const list: FeatureSwitch[] = [];
  const add = (key: string, on: unknown, path: string, field = 'enabled', needs: string | null = null) =>
    list.push({ key, on: Boolean(on), path: `/api/admin/tokens/${t.id}/${path}`, field, needs });
  const backend = part(t, 'backend') as (Part & { jobs?: { enabled?: boolean } | null });
  if (part(t, 'custom_domain')?.available) add('domain', part(t, 'custom_domain')?.enabled, 'domain-access');
  if (backend?.available) {
    add('backend', backend.enabled, 'backend');
    if (backend.jobs) add('jobs', backend.jobs.enabled, 'backend', 'jobs_enabled', 'backend');
    if (part(t, 'ai')?.available) add('ai', part(t, 'ai')?.enabled, 'ai');
    if (part(t, 'storage')?.available) add('storage', part(t, 'storage')?.enabled, 'storage');
    if (part(t, 'knowledge')?.available) add('knowledge', part(t, 'knowledge')?.enabled, 'knowledge');
    if (part(t, 'traces')?.available) add('traces', part(t, 'traces')?.enabled, 'traces');
  }
  if (part(t, 'playground')?.available) add('playground', part(t, 'playground')?.enabled, 'playground');
  if (part(t, 'leads')?.available) add('leads', part(t, 'leads')?.enabled, 'leads');
  if (part(t, 'site_feedback')?.available) add('feedback', part(t, 'site_feedback')?.enabled, 'site-feedback');
  return list;
}

export function masterState(list: FeatureSwitch[]): 'on' | 'off' | 'mixed' | 'none' {
  if (!list.length) return 'none';
  const on = list.filter((s) => s.on).length;
  return on === list.length ? 'on' : on === 0 ? 'off' : 'mixed';
}

/** Off or mixed switches the rest on, in order; all on switches everything off, in reverse (jobs before the backend). */
export function planFor(list: FeatureSwitch[]) {
  const turnOn = masterState(list) !== 'on';
  return { turnOn, steps: turnOn ? list.filter((s) => !s.on) : list.filter((s) => s.on).reverse() };
}

/** Runs the steps one at a time; a step whose prerequisite failed is skipped, not sent. */
export async function runPlan({ turnOn, steps }: ReturnType<typeof planFor>, post: (path: string, body: Record<string, boolean>) => Promise<unknown>) {
  const done: string[] = [];
  const failed: { key: string; error: string; needs?: string }[] = [];
  const failedKeys = new Set<string>();
  for (const s of steps) {
    if (turnOn && s.needs && failedKeys.has(s.needs)) { failed.push({ key: s.key, error: '', needs: s.needs }); failedKeys.add(s.key); continue; }
    try {
      await post(s.path, { [s.field]: turnOn });
      done.push(s.key);
    } catch (e) {
      failed.push({ key: s.key, error: (e as Error).message });
      failedKeys.add(s.key);
    }
  }
  return { done, failed };
}
