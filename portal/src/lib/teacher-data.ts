// What the teacher side loads once and shares: the projects and everything that waits on the teacher (the same calls as the classic page).
import { createContext, useContext } from 'react';
import { inboxCounts, inboxItems } from '@web/inbox.js';
import { api } from './api';
import { useResource, type Resource } from './resource';

export type Token = {
  id: string; slug: string; student_name?: string; status: string; url?: string; created_at?: number; expires_at?: number; warn_at?: number;
  last_deploy_at?: number; regen?: { state?: string; requested_at?: number; days?: number; reason?: string } | null;
  release?: { request?: { at?: number } | null } | null; storage?: { enabled?: boolean } | null;
  kit?: { version?: string; released?: boolean } | null; deploys?: number; [k: string]: unknown;
};
export type StaffInfo = { role: 'owner' | 'admin'; name?: string; enabled: boolean; owner_only: string[] };
export type TeacherData = {
  tokens: Token[];
  requests: Token[];
  limitRequests: Record<string, unknown>[];
  extras: Record<string, unknown>[];
  access: Record<string, unknown>[];
  feedback: Record<string, unknown>[];
  staff: StaffInfo;
};

const call = <T,>(path: string, signal: AbortSignal) => api<T>(path, { role: 'teacher', signal });
const quiet = <T,>(p: Promise<T>, fallback: T) => p.catch((e) => { if ((e as Error)?.name === 'AbortError') throw e; return fallback; });

export async function loadTeacher(signal: AbortSignal): Promise<TeacherData> {
  const [t, r, rr, access, fb, staff] = await Promise.all([
    call<{ tokens: Token[] }>('/api/admin/tokens', signal),
    call<{ requests: Token[]; limit_requests?: Record<string, unknown>[] }>('/api/admin/requests', signal),
    quiet(call<{ waiting: Record<string, unknown>[] }>('/api/admin/resource-requests', signal), { waiting: [] }),
    quiet(call<{ requests: Record<string, unknown>[] }>('/api/admin/access-requests', signal), { requests: [] }),
    quiet(call<{ portal: Record<string, unknown>[] }>('/api/admin/feedback', signal), { portal: [] }),
    quiet(call<Partial<StaffInfo>>('/api/admin/staff/me', signal), {}),
  ]);
  return {
    tokens: t.tokens ?? [],
    requests: r.requests ?? [],
    limitRequests: r.limit_requests ?? [],
    extras: rr.waiting ?? [],
    access: (access.requests ?? []).filter((x) => x.state === 'pending'),
    feedback: fb.portal ?? [],
    staff: {
      role: staff.role === 'admin' ? 'admin' : 'owner',
      name: typeof staff.name === 'string' ? staff.name : undefined,
      enabled: Boolean(staff.enabled),
      owner_only: Array.isArray(staff.owner_only) ? staff.owner_only : [],
    },
  };
}

export function inboxFrom(d: TeacherData | undefined) {
  if (!d) return [];
  return inboxItems({ regen: d.requests, limits: d.limitRequests, extras: d.extras, access: d.access, live: d.tokens, feedback: d.feedback });
}
export const countsFrom = (d: TeacherData | undefined) => inboxCounts(inboxFrom(d));

export const TeacherContext = createContext<Resource<TeacherData> | null>(null);
export function useTeacher() {
  const v = useContext(TeacherContext);
  if (!v) throw new Error('useTeacher outside the teacher side');
  return v;
}
export const useTeacherResource = () => useResource(loadTeacher);
