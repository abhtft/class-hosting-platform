// Leads: the data the Leads screen works with (GET /api/admin/leads, docs/LEADS.md), and the sums its charts draw.
// Everything here is plain functions, so the charts' numbers are unit-tested.
import { api } from './api';
import { nowSeconds } from './format';
import { countBy, type Lead, type Status, type Taps } from './lead-model';

export * from './lead-model';

export type LeadSite = { slug: string; total: number; new: number; won: number; week: number; last_at: number; enabled: boolean; id?: string };
export type LeadsData = {
  available: boolean; leads: Lead[]; total: number; cut: boolean; sites: LeadSite[]; sources: Record<string, number>;
  class: { institute?: string; privacy_url?: string; marketing?: boolean } | null; retention_days: number;
  removed?: { at: number; slug: string; count: number }[]; taps?: Taps;
};

export type LeadFilter = { slug?: string; status?: string };

export function loadLeads(filter: LeadFilter, signal?: AbortSignal) {
  const qs = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
  return api<LeadsData>(`/api/admin/leads${qs ? `?${qs}` : ''}`, { role: 'teacher', signal });
}

/** One site in the Coverage list (GET /api/admin/leads/coverage): is every enquiry captured? `links` is null until they are counted. */
export type CoverageSite = {
  slug: string; id: string; name: string; tag: string; enabled: boolean; links: Record<string, number> | null; links_at: number;
  taps: Record<string, number>; leads: number; last_lead: number; chat_at: number; warn: boolean;
};
export type Coverage = { available: boolean; days?: number; sites: CoverageSite[]; warnings: number };
export const loadCoverage = (signal?: AbortSignal) => api<Coverage>('/api/admin/leads/coverage', { role: 'teacher', signal });

export const updateLead = (id: string, body: Partial<Pick<Lead, 'status' | 'notes'>> & { tags?: string[] | string }, keepalive = false) =>
  api<{ lead: Lead }>(`/api/admin/leads/${encodeURIComponent(id)}`, { method: 'POST', body, role: 'teacher', keepalive });
export const deleteLead = (id: string, keepalive = false) =>
  api(`/api/admin/leads/${encodeURIComponent(id)}`, { method: 'DELETE', role: 'teacher', keepalive });

/** A WhatsApp link with a polite first line, or null without a phone number. */
export function whatsappLink(lead: Pick<Lead, 'phone'>, greeting: string) {
  const digits = (lead.phone || '').replace(/\D/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(greeting)}` : null;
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
