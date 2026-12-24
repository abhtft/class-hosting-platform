// Copy to dev (docs/COPY_TO_DEV.md): the calls of both sides, and the link that carries the one-time code from one portal to the other. The code is in
// the part after #, which browsers never send to a server.
import { api } from './api';
import { href } from './router';

export type CopyKey = { name: string; outside?: boolean; value?: boolean };
export type Offer = { to: string; keys: CopyKey[]; minutes: number };
export type Started = { code: string; to: string; expires_at: number };
export type Ticket = { from: string; code: string };
export type Seen = { slug: string; name: string; parts: string[]; keys: CopyKey[]; features: string[]; days: number; expires_at?: number; replaces: { id: string; at: number } | null };
export type Brought = { token: { id: string; slug: string; url: string }; notes: string[]; parts: string[]; replaced: boolean };
export type Published = { token: { id: string; slug: string; url: string }; missing: string[] };

const post = <T,>(path: string, body: unknown) => api<T>(path, { method: 'POST', body, role: 'teacher' });

export const loadOffer = (id: string) => api<Offer>(`/api/admin/tokens/${id}/copy`, { role: 'teacher' });
export const startCopy = (id: string, keys: string[]) => post<Started>(`/api/admin/tokens/${id}/copy`, { keys });
export const lookAtCopy = (t: Ticket) => post<Seen>('/api/admin/copies/look', t);
export const bringIn = (t: Ticket) => post<Brought>('/api/admin/copies/bring', t);
export const publishCopy = (id: string, t: Ticket) => post<Published>(`/api/admin/copies/${id}/publish`, t);

/** The other portal's Bring it in page, with this portal's own address and the code. */
export const bringInLink = (started: Started, own = location.origin) => `${started.to}/${href('/admin/bring-in', { from: own, code: started.code })}`;

// Signing in with Google leaves the page, so the link waits in this tab until the person is back.
const KEY = 'bring-in';
export function rememberTicket(t: Ticket) { try { sessionStorage.setItem(KEY, JSON.stringify(t)); } catch { /* the link can be opened again */ } }
export function takeTicket(): Ticket | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(KEY) || 'null') as Ticket | null;
    sessionStorage.removeItem(KEY);
    return t?.from && t.code ? t : null;
  } catch { return null; }
}
