// The student workspace (decision 6): what the student's own page loads (GET /api/student/me) and the pure helpers its screens use.
// The same calls as the classic page (web/student.js), so nothing changes on the server.
import type { Lead, Taps } from './lead-model';
import { createContext, useContext } from 'react';
import { api } from './api';
import { nowSeconds } from './format';
import { projectState } from './projects';
import { useResource, type Resource } from './resource';
import type { Token } from './teacher-data';

/** One kept version of the live site, newest first (lambda/releases.py). `from`: the version it copies; `saved`: kept as it was, before the first Make live. */
export type ReleaseVersion = { id: string; version: number; at: number; who?: string; approved_by?: string; parts?: string[]; live?: boolean; from?: number; saved?: boolean; copied?: boolean };
export type Release = {
  available?: boolean; preview_url?: string; has_live?: boolean; has_preview?: boolean;
  candidate?: Record<string, number>; preview_is_newer?: boolean;
  can_make_live?: boolean; approval_required?: boolean; request?: { at?: number } | null; declined?: { at?: number; note?: string } | null;
  history?: ReleaseVersion[]; keeps?: number; save_first?: boolean;
};
export type StudentToken = Token & {
  url: string; offline_at?: number; can_deploy?: boolean; can_request_regen?: boolean;
  regen?: { state?: string; requested_at?: number; resolved_at?: number; reason?: string } | null;
  release?: Release | null; custom_domain?: { available?: boolean; enabled?: boolean; domain?: string; state?: string } | null;
  leads?: { available?: boolean; enabled?: boolean } | null; site_feedback?: { available?: boolean; enabled?: boolean } | null;
};
export type StudentLeads = {
  enabled: boolean; total: number; statuses: Record<string, number>; last14: number[]; sources: Record<string, number>; unmasked?: boolean;
  channels: Record<string, number>; overview: { total: number; week: number; week_before: number; created: number[] };
  leads: Lead[]; taps?: Taps;
};

const call = <T,>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}) => api<T>(path, { role: 'student', ...opts });

export const loadMe = async (signal: AbortSignal) => (await call<{ token: StudentToken }>('/api/student/me', { signal })).token;
export const signInWithToken = (token: string) => api<{ session: string; token: StudentToken }>('/api/student/login', { method: 'POST', body: { token } });
export const requestMoreTime = async (note: string) => (await call<{ token: StudentToken }>('/api/student/regen-request', { method: 'POST', body: { note } })).token;
export const loadStudentLeads = (signal?: AbortSignal) => call<StudentLeads>('/api/student/leads', { signal });

export const StudentContext = createContext<Resource<StudentToken> | null>(null);
export function useStudent() {
  const v = useContext(StudentContext);
  if (!v) throw new Error('useStudent outside the student side');
  return v;
}
export const useStudentResource = () => useResource(loadMe);

/** How much of the project's time has gone, 0 to 100 (for the bar on Overview). */
export function lifePercent(t: StudentToken, now = nowSeconds()) {
  const start = t.created_at ?? now;
  const end = t.expires_at ?? now;
  if (end <= start) return 100;
  return Math.min(100, Math.max(0, Math.round(((now - start) / (end - start)) * 100)));
}
export const daysLeft = (t: StudentToken, now = nowSeconds()) => Math.max(0, Math.ceil(((t.expires_at ?? now) - now) / 86400));

export type Notice = { key: string; tone: 'info' | 'warning' | 'danger' | 'success'; days?: number; at?: number; reason?: string };
/** The notices the classic status card shows, in the same order. */
export function noticesOf(t: StudentToken, now = nowSeconds()): Notice[] {
  const regen = t.regen ?? {};
  if (regen.state === 'pending') return [{ key: 'pending', tone: 'info', at: regen.requested_at }];
  const out: Notice[] = [];
  if (t.status === 'offline') out.push({ key: 'offline', tone: 'danger' });
  else if (t.status === 'expired') out.push({ key: 'expired', tone: 'danger', days: Math.max(0, Math.ceil(((t.offline_at ?? now) - now) / 86400)) });
  else if (t.status === 'active' && t.can_request_regen) out.push({ key: 'ending', tone: 'warning', days: daysLeft(t, now) });
  if (regen.state === 'denied') out.push({ key: 'denied', tone: 'info', reason: regen.reason || '' });
  if (regen.state === 'approved' && regen.resolved_at && now - regen.resolved_at < 7 * 86400) out.push({ key: 'approved', tone: 'success', at: regen.resolved_at });
  return out;
}

export type Step = { key: 'upload' | 'preview' | 'live'; state: 'done' | 'current' | 'todo' | 'waiting' };
/** The publish steps: upload then live, or upload, check the preview, then make it live when the platform has preview sites. */
export function publishSteps(t: StudentToken): Step[] {
  const uploaded = Boolean(t.last_deploy_at) || Object.keys(t.release?.candidate ?? {}).length > 0;
  if (!t.release?.available) return [{ key: 'upload', state: uploaded ? 'done' : 'current' }, { key: 'live', state: t.last_deploy_at ? 'done' : 'todo' }];
  const r = t.release;
  const hasPreview = Object.keys(r.candidate ?? {}).length > 0;
  const newer = Boolean(r.preview_is_newer);
  return [
    { key: 'upload', state: hasPreview || t.last_deploy_at ? 'done' : 'current' },
    { key: 'preview', state: hasPreview ? (newer ? 'current' : 'done') : 'todo' },
    { key: 'live', state: r.request ? 'waiting' : hasPreview && !newer ? 'done' : 'todo' },
  ];
}

export type NextStep = { key: 'upload' | 'live' | 'domain'; done: boolean; path: string };
/** The first-run list on Overview: only what applies to this project. */
export function nextSteps(t: StudentToken): NextStep[] {
  const out: NextStep[] = [{ key: 'upload', done: Boolean(t.last_deploy_at) || Object.keys(t.release?.candidate ?? {}).length > 0, path: '/workspace/publish' }];
  if (t.release?.available) out.push({ key: 'live', done: Boolean(t.last_deploy_at) && !t.release.preview_is_newer, path: '/workspace/publish' });
  if (t.custom_domain?.available && t.custom_domain.enabled) out.push({ key: 'domain', done: t.custom_domain.state === 'active', path: '/workspace/settings' });
  return out;
}

export const studentState = (t: StudentToken, now = nowSeconds()) => projectState(t, now);

/** This tab is the owner's user view (sessionStorage, this tab only; set when the admin console hands the session over). */
export const PREVIEW_KEY = 'portal-preview';
/** Which User view press this tab's session came from (the `open` value in its address), so an older project's session is never shown for a new press. */
export const PREVIEW_OPEN_KEY = 'portal-preview-open';
export const isPreviewTab = () => { try { return sessionStorage.getItem(PREVIEW_KEY) === '1'; } catch { return false; } };
