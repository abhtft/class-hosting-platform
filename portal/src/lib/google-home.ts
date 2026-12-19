// A user's Google home (My projects): the projects shared with their Google account, their requests, shared team files and the form to ask
// for a new project. The same calls as the classic page (web/google.js), with the user's Google session (role 'user').
import { api } from './api';
import { getSession } from './session';
import type { StudentToken } from './student';

export type HomeSite = StudentToken & { people?: number; playground?: Playground };
export type HomeRequest = {
  id: string; kind: 'new_site' | 'join_project'; state: string; created_at?: number; error?: string; teacher_note?: string;
  requested: { days?: number; slug?: string; project?: string }; granted?: { days?: number } | null;
};
export type TeamFile = { id: string; title: string; state: 'member' | 'pending' | 'none'; frozen?: boolean };
export type Home = {
  user: { name?: string; email: string }; level: 'member' | 'visitor' | string; sites: HomeSite[]; requests: HomeRequest[];
  projects: TeamFile[]; limits: { sites: number };
};

const go = <T,>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}) => api<T>(path, { role: 'user', ...opts });
const post = <T,>(path: string, body: unknown = {}) => go<T>(path, { method: 'POST', body });

export const hasGoogleSession = () => Boolean(getSession('user'));
export const loadHome = (signal: AbortSignal) => go<Home>('/api/student/google/home', { signal });
export type GitHub = { available?: boolean; login?: string };
export const loadGithub = async () => (await go<GitHub>('/api/student/google/github').catch(() => null)) ?? {};
export const startGithub = async () => (await post<{ url: string }>('/api/student/google/github/start')).url;
export const disconnectGithub = () => post('/api/student/google/github/disconnect');
export const makePlayground = async (id: string) => (await post<{ playground: Playground }>(`/api/student/google/sites/${id}/playground`)).playground;
export const checkPlayground = async (id: string) => (await post<{ playground: Playground & { message?: string } }>(`/api/student/google/sites/${id}/playground/check`)).playground;
export const refreshPlayground = (id: string) => go(`/api/student/google/sites/${id}/playground`);

export type Playground = {
  available?: boolean; enabled?: boolean; state?: string; error?: string; repo?: string; url?: string; invitation_url?: string;
  people?: Record<string, string>; editors?: Partial<Record<'claude' | 'codespaces' | 'githubdev', string>>;
};
export type PlaygroundPlan =
  | { kind: 'none' } | { kind: 'off' } | { kind: 'connect' } | { kind: 'creating' } | { kind: 'note'; text: 'archived' | 'released' | 'noApp' }
  | { kind: 'make'; retry: boolean; error: string } | { kind: 'join'; error: string } | { kind: 'accept'; url: string }
  | { kind: 'open'; repo: string; url: string; editors: NonNullable<Playground['editors']>; login: string };

/** What a project card shows about the Playground (web/playground.js playgroundPlan, the same rules). */
export function playgroundPlan(p: Playground | undefined | null, github: GitHub): PlaygroundPlan {
  if (!p || !p.available) return { kind: 'none' };
  if (!p.enabled) return github.available ? { kind: 'off' } : { kind: 'none' };
  if (p.state === 'archived') return { kind: 'note', text: 'archived' };
  if (p.state === 'released') return { kind: 'note', text: 'released' };
  if (!github.available) return { kind: 'note', text: 'noApp' };
  if (!github.login) return { kind: 'connect' };
  if (p.state === 'creating') return { kind: 'creating' };
  if (p.state !== 'ready') return { kind: 'make', retry: p.state === 'failed', error: p.error || '' };
  const me = (p.people || {})[github.login];
  if (!me) return { kind: 'join', error: p.error || '' };
  if (me === 'invited') return { kind: 'accept', url: p.invitation_url || p.url || '' };
  return { kind: 'open', repo: p.repo || '', url: p.url || '', editors: p.editors || {}, login: github.login };
}
export const openSite = async (id: string) => (await post<{ session: string }>(`/api/student/google/sites/${id}/open`)).session;
export const siteToken = async (id: string) => (await post<{ token: string }>(`/api/student/google/sites/${id}/token`)).token;
export const newSiteToken = async (id: string) => (await post<{ token: string }>(`/api/student/google/sites/${id}/token/new`)).token;
export const withdrawRequest = (id: string) => post(`/api/student/google/requests/${id}/withdraw`);
export const askToJoin = (project: string, site: string) => post('/api/student/google/requests', { kind: 'join_project', project, site });
export const askForProject = (body: ReturnType<typeof requestBody>) => post('/api/student/google/requests', body);

/** The features a user can ask for (web/google.js FEATURES); the Playground only once the platform's GitHub App is stored. */
export const FEATURE_KEYS = ['backend', 'ai', 'storage', 'knowledge', 'traces', 'domain', 'playground'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export const requestFeatures = (githubAvailable: boolean) => FEATURE_KEYS.filter((k) => k !== 'playground' || githubAvailable);
export const DAYS = [7, 14, 30, 60, 90] as const;

export type RequestForm = { days: number; slug: string; note: string; features: FeatureKey[]; runs?: string; usd?: string; mb?: string };
/** The request body, exactly as web/google.js requestBody(): only the ticked features, with the numbers typed. */
export function requestBody(f: RequestForm) {
  const features: Record<string, Record<string, unknown>> = {};
  for (const name of f.features) features[name] = { enabled: true };
  const num = (v?: string) => (String(v ?? '').trim() === '' ? null : Number(v));
  if (features.backend && num(f.runs)) Object.assign(features.backend, { runs_limit: num(f.runs), runs_period: 'day' });
  if (features.ai && num(f.usd)) Object.assign(features.ai, { limit_usd: num(f.usd), period: 'month' });
  if (features.storage && num(f.mb)) Object.assign(features.storage, { data_mb: num(f.mb) });
  return { kind: 'new_site' as const, days: Number(f.days), slug: f.slug.trim().toLowerCase(), note: f.note.trim(), features };
}

/** Requests still waiting, newest first, and the rest (web/cards.js studentCards). */
export function splitRequests(requests: HomeRequest[]) {
  const waiting = requests.filter((r) => r.state === 'pending' || r.state === 'approving').sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  const earlier = requests.filter((r) => r.state !== 'pending' && r.state !== 'approving');
  return { waiting, earlier };
}
