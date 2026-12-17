// The central AI route list (Step 5 of the AI retries plan): what GET /api/admin/ai-routes returns, and the pure helpers the AI routes
// screen and the Home banner use (moving a route, its price, the "costs more than 3x Priority 1" warning, Priority 1's health).
import { api } from './api';

export type Route = { provider: 'gemini' | 'openrouter' | 'bedrock'; model: string; wait?: number; keys?: string[]; price?: [number, number] };
export type Health = { state: 'green' | 'amber' | 'red' | 'unknown'; failures: number; answers_today: number; failures_today: number; fallbacks_today: number };
export type RoutesView = {
  version: number; saved: boolean; lists: { default: Route[]; images?: Route[] }; built_in: { default: Route[] };
  updated_at?: number | null; by?: string | null; history: { version: number; at?: number; by?: string; lists?: unknown }[];
  uses: string[]; max_routes: number; gemini_models: string[]; enabled?: boolean; price_table?: Record<string, [number, number]>;
  health?: { day?: string; routes: Record<string, Health>; final_failures_today: number | null };
  students_updated?: { updated: number; failed: number } | null;
};
export type TestResult = { route: string; answered: boolean; status_code: number; model?: string; via?: string; cost_micro?: number; ms: number; error?: string };

/** How many times Priority 1's price a route may cost before the screen warns. */
export const PRICE_WARN_TIMES = 3;

export const routeId = (r: Route) => `${r.provider}:${r.model}`;

export const loadRoutes = (signal?: AbortSignal) => api<RoutesView>('/api/admin/ai-routes', { role: 'teacher', signal });
export const saveRoutes = (version: number, lists: RoutesView['lists']) => api<RoutesView>('/api/admin/ai-routes', { method: 'PUT', role: 'teacher', body: { version, lists } });
export const resetRoutes = (version: number) => api<RoutesView>('/api/admin/ai-routes', { method: 'PUT', role: 'teacher', body: { version, reset: true } });
export const testRoute = (route: Route) => api<TestResult>('/api/admin/ai-routes/test', { method: 'POST', role: 'teacher', body: { route } });

/** The list with the route at `index` moved by `by` places (up is -1). Out of range: the same list. */
export function move<T>(list: T[], index: number, by: number): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item);
  return next;
}

/** [in, out] US dollars per million tokens, as the server's ai_router.price_of: the route's own price, else Gemini's table for a Gemini model
 * (also through OpenRouter as google/...). null when the price is not known (an OpenRouter model of another family without its own price). */
export function priceOf(route: Route, table: Record<string, [number, number]> = {}): [number, number] | null {
  if (Array.isArray(route.price) && route.price.length === 2) return [Number(route.price[0]), Number(route.price[1])];
  const model = route.provider === 'openrouter' && route.model.startsWith('google/') ? route.model.slice('google/'.length) : route.model;
  if ((route.provider === 'gemini' || route.provider === 'openrouter') && table[model]) return [table[model][0], table[model][1]];
  return null;
}

/** How many times Priority 1's price this route costs (the larger of the input and output ratios), or null when either price is unknown or free. */
export function timesFirst(route: Route, first: Route | undefined, table: Record<string, [number, number]> = {}): number | null {
  if (!first) return null;
  const p = priceOf(route, table);
  const q = priceOf(first, table);
  if (!p || !q) return null;
  const ratios = [0, 1].filter((i) => q[i] > 0).map((i) => p[i] / q[i]);
  return ratios.length ? Math.max(...ratios) : null;
}

export const overPrice = (route: Route, first: Route | undefined, table?: Record<string, [number, number]>) => {
  const t = timesFirst(route, first, table);
  return t !== null && t > PRICE_WARN_TIMES ? t : null;
};

/** Priority 1 of the list in use and its health, when that route is red (the Home banner). */
export function firstRed(view: RoutesView | null | undefined): { route: Route; health: Health } | null {
  const first = view?.lists?.default?.[0];
  const health = first ? view?.health?.routes?.[routeId(first)] : undefined;
  return first && health && health.state === 'red' ? { route: first, health } : null;
}

/** True when two lists name the same routes in the same order with the same settings. */
export const sameList = (a: Route[], b: Route[]) => JSON.stringify(a) === JSON.stringify(b);
