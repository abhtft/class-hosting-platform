// The "Send feedback" form in the new portal (the classic web/feedback.js, native): type, area, summary, details, an optional screenshot and,
// when ticked, the current screen's details. The server side is lambda/feedback.py, with the same routes and bodies as before: a project's
// own session sends to /api/student/feedback; the owner, an admin or a Google user sends to /api/feedback. Screenshots go straight from
// the browser to S3 with a short-lived upload form.
import { ApiError, api } from './api';
import { getSession, type Role } from './session';

export const FEEDBACK_KINDS = ['bug', 'idea', 'ux', 'other'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_SUMMARY = 140;
export const MAX_DETAILS = 2000;

/** The page name the server knows: 'teacher' for the owner and admins, 'student' for a user's workspace and My projects. */
export const feedbackPage = (side: 'teacher' | 'student') => (side === 'teacher' ? 'teacher' : 'student');

/** Who sends: a project's own session first (it can read replies), then the owner's, then the Google user's. */
export function senderRole(side: 'teacher' | 'student', has: (r: Role) => boolean = (r) => Boolean(getSession(r))): Role | undefined {
  const order: Role[] = side === 'teacher' ? ['teacher', 'user', 'student'] : ['student', 'user', 'teacher'];
  return order.find(has);
}

/** Why a picked file cannot be attached ('' when it can). The words come from the caller so they stay in strings.ts. */
export function imageProblem(file: { type: string; size: number } | null | undefined, words: { none: string; type: string; big: string; empty: string }) {
  if (!file) return words.none;
  if (!IMAGE_TYPES.includes(file.type)) return words.type;
  if (file.size > MAX_IMAGE_BYTES) return words.big;
  if (!file.size) return words.empty;
  return '';
}

/** Project, screen and window size, sent only when "Include current screen details" is ticked. */
export function screenDetails({ page, area, project, width, height }: { page: string; area: string; project?: string; width?: number; height?: number }) {
  const out: Record<string, string> = { screen: `${page}#${area || 'other'}` };
  if (project) out.project = String(project).slice(0, 80);
  if (width && height) out.viewport = `${Math.round(width)}x${Math.round(height)}`;
  return out;
}

/** The request body (kept apart from the screen so the tests can check it), as web/feedback.js feedbackBody(). */
export function feedbackBody({ page, type, area, summary, details, context, image }: {
  page: string; type: FeedbackKind; area: string; summary: string; details: string; context?: Record<string, string> | null; image?: string | null;
}) {
  const body: Record<string, unknown> = { page, type, area: area || '', summary: summary.trim(), details: details.trim() };
  if (context) body.context = context;
  if (image) body.image = image;
  return body;
}

/** Upload one screenshot: ask the portal for an upload form, then send the file straight to S3. Returns the S3 key. */
export async function uploadImage(file: File, role: Role | undefined, failed: string) {
  const form = await api<{ key: string; upload: { url: string; fields: Record<string, string> } }>(
    role === 'student' ? '/api/student/feedback/upload' : '/api/feedback/upload', { method: 'POST', role, body: { content_type: file.type, size: file.size } });
  const data = new FormData();
  for (const [k, v] of Object.entries(form.upload.fields)) data.append(k, v);
  data.append('file', file);
  const res = await fetch(form.upload.url, { method: 'POST', body: data }).catch(() => null);
  if (!res || !res.ok) throw new ApiError(res?.status || 0, failed);
  return form.key;
}

/** Send the feedback with the sender's session. */
export const sendFeedback = (role: Role | undefined, body: Record<string, unknown>) =>
  api(role === 'student' ? '/api/student/feedback' : '/api/feedback', { method: 'POST', role, body });

export type OwnFeedback = { id: string; type?: string; area?: string; summary?: string; message?: string; created_at: number; done?: boolean; has_image?: boolean; reply?: { text: string } };

/** A project's own feedback, newest first (the "Your feedback" list); only a project's session can read it. */
export const ownFeedback = () => api<{ open?: number; items?: OwnFeedback[] }>('/api/student/feedback', { role: 'student' });
