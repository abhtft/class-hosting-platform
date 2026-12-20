// Leads: the data the Leads screen works with (GET /api/admin/leads, docs/LEADS.md), and the sums its charts draw.
// Everything here is plain functions, so the charts' numbers are unit-tested.
import { api } from './api';
import { dayKey, nowSeconds } from './format';

export const STATUSES = ['new', 'contacted', 'qualified', 'won', 'lost', 'spam'] as const;
export type Status = (typeof STATUSES)[number];
/** The forward path a lead travels; lost and spam are exits, not steps. */
export const FUNNEL: Status[] = ['new', 'contacted', 'qualified', 'won'];
/** Board columns in order; spam shows only when a lead is in it. */
export const BOARD: Status[] = ['new', 'contacted', 'qualified', 'won', 'lost', 'spam'];

export type Lead = {
  id: string; slug: string; created_at: number; updated_at?: number; name: string; phone?: string; email?: string;
  interest?: string; interests?: string[]; note?: string; page?: string; ref?: string;
  utm?: Record<string, string>; click?: Record<string, string>; status: Status; tags?: string[]; notes?: string; visits?: number; marketing?: boolean;
};
export type LeadSite = { slug: string; total: number; new: number; won: number; week: number; last_at: number; enabled: boolean };
export type LeadsData = {
  available: boolean; leads: Lead[]; total: number; cut: boolean; sites: LeadSite[]; sources: Record<string, number>;
  class: { institute?: string; privacy_url?: string; marketing?: boolean } | null; retention_days: number;
  removed?: { at: number; slug: string; count: number }[];
};

export type LeadFilter = { slug?: string; status?: string };

export function loadLeads(filter: LeadFilter, signal?: AbortSignal) {
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
  return api<LeadsData>(`/api/admin/leads${qs ? `?${qs}` : ''}`, { role: 'teacher', signal });
}

export const updateLead = (id: string, body: Partial<Pick<Lead, 'status' | 'notes'>> & { tags?: string[] | string }, keepalive = false) =>
  api<{ lead: Lead }>(`/api/admin/leads/${encodeURIComponent(id)}`, { method: 'POST', body, role: 'teacher', keepalive });
export const deleteLead = (id: string, keepalive = false) =>
  api(`/api/admin/leads/${encodeURIComponent(id)}`, { method: 'DELETE', role: 'teacher', keepalive });

/** Where a lead came from, in the same words as the classic tab: campaign, ad click, referring site or direct. */
export function sourceOf(lead: Pick<Lead, 'utm' | 'click' | 'ref'>) {
  const u = lead.utm || {};
  if (u.utm_source) return [u.utm_source, u.utm_campaign].filter(Boolean).join(' / ');
  if (lead.click?.fbclid) return 'meta (click)';
  if (lead.click?.gclid) return 'google (click)';
  return lead.ref || 'direct';
}

/** A WhatsApp link with a polite first line, or null without a phone number. */
export function whatsappLink(lead: Pick<Lead, 'phone'>, greeting: string) {
  const digits = (lead.phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(greeting)}` : null;
}

export function countBy(leads: Pick<Lead, 'status'>[]) {
  const out = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const l of leads) if (l.status in out) out[l.status] += 1;
  return out;
}

/**
 * The funnel: how many leads reached each step. A lead counts at its own step and every step before it, so a won lead was also
 * contacted and qualified. Lost and spam are left out (where they dropped off is not recorded).
 */
export function funnel(leads: Pick<Lead, 'status'>[], counts?: Partial<Record<Status, number>>) {
  const c = counts ? { ...countBy([]), ...counts } : countBy(leads);
  const steps = FUNNEL.map((s, i) => ({ status: s, count: FUNNEL.slice(i).reduce((a, x) => a + c[x], 0) }));
  const top = steps[0]?.count || 0;
  return steps.map((s) => ({ ...s, share: top ? s.count / top : 0 }));
}

/** New leads per day for the last `days` days, ending today in the viewer's time zone. Days with none are 0. */
export function trend(leads: Pick<Lead, 'created_at'>[], days = 30, now = nowSeconds()) {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) keys.push(dayKey(now - i * 86400));
  const counts = new Map(keys.map((k) => [k, 0]));
  for (const l of leads) {
    const k = dayKey(l.created_at);
    if (counts.has(k)) counts.set(k, (counts.get(k) || 0) + 1);
  }
  return keys.map((k) => ({ day: k, count: counts.get(k) || 0 }));
}

/** Totals over the sites: leads, new, this week, won; plus last week (from the leads shown) and the win rate. */
export function summary(data: Pick<LeadsData, 'sites' | 'leads'>, now = nowSeconds()) {
  const all = data.sites.reduce((a, s) => ({ total: a.total + s.total, new: a.new + s.new, week: a.week + s.week, won: a.won + s.won }), { total: 0, new: 0, week: 0, won: 0 });
  const lastWeek = data.leads.filter((l) => l.created_at < now - 7 * 86400 && l.created_at >= now - 14 * 86400).length;
  const c = countBy(data.leads);
  const closed = c.won + c.lost;
  return { ...all, lastWeek, closed, wonShown: c.won, winRate: closed ? c.won / closed : 0, collecting: data.sites.filter((s) => s.enabled).length };
}

export function sourceRows(sources: Record<string, number>, max = 6) {
  const rows = Object.entries(sources).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
  if (rows.length <= max) return rows;
  const rest = rows.slice(max - 1).reduce((a, r) => a + r.count, 0);
  return [...rows.slice(0, max - 1), { name: 'other', count: rest }];
}

/** Client-side search over what the server already sent (instant), same fields as the server's search. */
export function matches(lead: Lead, q: string) {
  if (!q) return true;
  const hay = [lead.name, lead.phone, lead.email, lead.interest, lead.note, lead.notes, lead.slug, lead.page, ...(lead.tags || []), ...Object.values(lead.utm || {})]
    .filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q.trim().toLowerCase());
}

/** Tags from a comma-separated text, as the server cleans them: lower case, no blanks, no repeats. */
export function parseTags(text: string) {
  const out: string[] = [];
  for (const raw of text.split(',')) {
    const t = raw.trim().replace(/\s+/g, ' ').toLowerCase();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Exact counts from the server (lead summaries, off unless the stack has LeadsSummaryEnabled): by status, source and UTC day. */
export type ExactSummary = {
  total: number; statuses: Partial<Record<Status, number>>; sources: Record<string, number>;
  days: { day: string; count: number }[]; contact: { measured: number; median_hours: number | null };
};

/** The exact summary, or null when the platform doesn't offer it (switch off, older server, no table, any error): the screen then counts the list. */
export async function loadExactSummary(slug: string, signal?: AbortSignal): Promise<ExactSummary | null> {
  try {
    const r = await api<ExactSummary & { enabled?: boolean; available?: boolean }>(
      `/api/admin/leads/summary${slug ? `?slug=${encodeURIComponent(slug)}` : ''}`, { role: 'teacher', signal });
    return r && r.enabled && r.available ? r : null;
  } catch {
    return null;
  }
}
