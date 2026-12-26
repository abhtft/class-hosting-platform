// What a lead is, and the sums the charts draw. No calls to the server here: the client app (src/client/) shares this file, and must
// not carry the admin's calls with it. lib/leads.ts re-exports everything, so the portal's screens import from there.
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
  level?: string; channel?: string; needs_reply?: boolean; missed_call?: boolean; tapped?: string[];
  /** Every message the person sent, oldest first (`note` is the newest). */
  history?: { at: number; note: string; channel: string }[];
};
/** Taps on a site's call, WhatsApp and e-mail links in the last `days` days: numbers beside the leads, never leads. */
export type Taps = { days: number; total: number; kinds: Record<string, number>; pages: { name: string; count: number }[]; campaigns: { name: string; count: number }[] };
/** Where a lead came from, in the same words as the classic tab: campaign, ad click, referring site or direct. */
export function sourceOf(lead: Pick<Lead, 'utm' | 'click' | 'ref'>) {
  const u = lead.utm || {};
  if (u.utm_source) return [u.utm_source, u.utm_campaign].filter(Boolean).join(' / ');
  if (lead.click?.fbclid) return 'meta (click)';
  if (lead.click?.gclid) return 'google (click)';
  return lead.ref || 'direct';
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
