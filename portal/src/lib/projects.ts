// The Projects screen's data: the classic page's ordering and filters (web/cards.js, one source of truth), a project's state and
// features, and the calls (the same routes and bodies as the classic page).
import { FILTERS, SORTS, filterProjects, sortProjects, waitingIds } from '@web/cards.js';
import { api } from './api';
import { day, nowSeconds } from './format';
import { storeOf } from './store';
import type { TeacherData, Token } from './teacher-data';

export { FILTERS, SORTS, filterProjects, sortProjects };
export const DURATIONS = [7, 14, 30, 60, 90, 180];

export type ProjectState = 'active' | 'ending' | 'expired' | 'offline' | 'revoked';
export function projectState(t: Token, now = nowSeconds()): ProjectState {
  if (t.status === 'revoked') return 'revoked';
  if (t.archived || t.status === 'offline') return 'offline';
  if (t.status === 'active') return t.warn_at && now >= t.warn_at ? 'ending' : 'active';
  return 'expired';
}

type Feature = { available?: boolean; enabled?: boolean } | null | undefined;
const on = (f: unknown) => !!(f as Feature)?.enabled && (f as Feature)?.available !== false;
/** What is switched on for a project, in a fixed order. */
export function featuresOf(t: Token): string[] {
  return [
    on(t.backend) && 'backend', on(t.ai) && 'ai', on(t.storage) && 'storage', on(t.knowledge) && 'books', on(t.custom_domain) && 'domain',
  ].filter(Boolean) as string[];
}

/** Projects with any request waiting (more time on the token itself, or a setting or extras request). */
export function waitingSet(d: TeacherData | undefined) {
  return d ? waitingIds(d.limitRequests, d.extras) : new Set<string>();
}

/** The projects shown for a search, filter and sort (the classic page's functions). */
export function shownProjects(d: TeacherData | undefined, { q = '', filter = 'all', sort = 'recent', tag = '' }, now = nowSeconds()) {
  const list = (d?.tokens ?? []).filter((t) => !tag || storeOf(t).tag === tag);
  return sortProjects(filterProjects(list, { q, filter, now, waiting: waitingSet(d) }), sort);
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
};
/** A CSV of the projects (no tokens or secrets): name, site, address, state, end date, last deploy and what is switched on. */
export function projectsCsv(list: Token[], now = nowSeconds()) {
  const head = ['user', 'site', 'address', 'state', 'ends', 'last_deploy', 'switched_on', 'tag'];
  const rows = list.map((t) => [t.student_name ?? '', t.slug, t.url ?? '', projectState(t, now), day(t.expires_at), day(t.last_deploy_at), featuresOf(t).join(' '), storeOf(t).tag]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

const post = (path: string, body: unknown = {}, keepalive = false) => api(path, { method: 'POST', body, role: 'teacher', keepalive });
export const createProject = (body: { days: number; student_name?: string; slug?: string }) =>
  api<{ token: string; item: Token }>('/api/admin/tokens', { method: 'POST', body, role: 'teacher' });
export const extendProject = (id: string, days: number) => post(`/api/admin/tokens/${id}/extend`, { days });
export const takeOffline = (id: string, keepalive = false) => post(`/api/admin/tokens/${id}/offline`, {}, keepalive);
export const bringOnline = (id: string, keepalive = false) => post(`/api/admin/tokens/${id}/online`, {}, keepalive);
export const revokeProject = (id: string) => post(`/api/admin/tokens/${id}/revoke`);

/** The student page next to the portal app, for the message a teacher sends a new student. */
/** Where a user signs in: the new portal's workspace (the classic student.html would only forward there). */
export const studentPortalUrl = () => new URL('index.html#/workspace', location.href).href;
