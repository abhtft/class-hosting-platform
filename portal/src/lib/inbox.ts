// The Inbox's calls: the same routes and bodies as the classic Inbox (web/teacher.js), so answering here or there is the same act.
import { INBOX_KINDS, filterInbox, type InboxKind, type InboxRow } from '@web/inbox.js';
import { api } from './api';

export { INBOX_KINDS, filterInbox };
export type { InboxKind, InboxRow };

export const DURATIONS = [7, 14, 30, 60, 90, 180];
const post = (path: string, body: unknown = {}, keepalive = false) => api(path, { method: 'POST', body, role: 'teacher', keepalive });

/** The duration a project started with, so "more time" can offer the same length first. */
export function originalDays(t: { created_at?: number; expires_at?: number }): number {
  if (t.created_at == null || t.expires_at == null) return 30;
  return Math.max(1, Math.round((t.expires_at - t.created_at) / 86400));
}
export function durationOptions(original: number): number[] {
  return [...new Set([original, ...DURATIONS])].sort((a, b) => a - b);
}

/** What a row can do here without the classic screen. The rest opens the classic screen in a side panel ("Review…"). */
export function nativeActions(row: InboxRow): ('approve' | 'decline' | 'done' | 'reply' | 'acted' | 'dismiss')[] {
  const s = row.source ?? {};
  switch (row.kind) {
    case 'time': case 'setting': case 'live': return ['approve', 'decline'];
    case 'project': return ['approve', 'decline'];
    case 'feedback':
      if (s.page === 'report' && s.status) return s.status === 'open' ? ['acted', 'dismiss'] : [];
      return s.kind === 'student' ? ['reply', 'done'] : ['done'];
    default: return [];
  }
}
/** The classic panel that handles the rest of a row, or null when everything is native. */
/** Rows whose answer needs more than a button: they open a native side panel (Make live, AWS extras, a project request, a report). */
export function reviewTarget(row: InboxRow): { kind: 'live' | 'extras' | 'project' | 'report'; id?: string } | null {
  const s = row.source ?? {};
  switch (row.kind) {
    case 'extras': return { kind: 'extras' };
    case 'project': return s.kind === 'new_site' ? { kind: 'project' } : null;
    case 'live': return { kind: 'live', id: String(s.id) };
    case 'feedback': return s.page === 'report' && s.status ? { kind: 'report' } : null;
    default: return null;
  }
}

export const approveTime = (id: string, days: number) => post(`/api/admin/tokens/${id}/approve`, { days });
export const denyTime = (id: string, reason: string) => post(`/api/admin/tokens/${id}/deny`, { reason });
export const approveSetting = (tokenId: string, requestId: string, value?: number) =>
  post(`/api/admin/tokens/${tokenId}/limit-requests/${requestId}/approve`, value === undefined ? {} : { value });
export const denySetting = (tokenId: string, requestId: string, reason: string) =>
  post(`/api/admin/tokens/${tokenId}/limit-requests/${requestId}/deny`, { reason });
/** Approve a waiting Make live. The site that is live today is saved as a version first (a no-op when one already holds it). */
export const approveLive = async (id: string) => { await post(`/api/admin/tokens/${id}/live/save`, {}); return post(`/api/admin/tokens/${id}/live/approve`, { confirm: true }); };
export const declineLive = (id: string, note: string) => post(`/api/admin/tokens/${id}/live/decline`, { note });
export const acceptAccess = (id: string, keepalive = false) => post(`/api/admin/access-requests/${id}/decide`, { action: 'accept' }, keepalive);
export const rejectAccess = (id: string, note: string) => post(`/api/admin/access-requests/${id}/decide`, { action: 'reject', note });
export const feedbackDone = (id: string, keepalive = false) => post(`/api/admin/feedback/${id}/done`, {}, keepalive);
export const feedbackReply = (id: string, text: string) => post(`/api/admin/feedback/${id}/reply`, { text });
export const reportStatus = (id: string, status: 'acted' | 'dismissed' | 'open', keepalive = false) => post(`/api/admin/feedback/${id}/status`, { status }, keepalive);

/** A short quote for the row: the student's note or the message, cut to one line. */
export function quoteOf(row: InboxRow): string {
  const s = row.source ?? {};
  const raw = row.kind === 'time' ? s.regen?.note ?? s.regen?.reason
    : row.kind === 'setting' ? s.request?.note
    : row.kind === 'feedback' ? s.details ?? s.message
    : row.kind === 'extras' ? s.note
    : '';
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}
