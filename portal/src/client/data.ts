// What /api/client/* sends, and the words the client app uses for it.
import type { Lead } from '@/lib/lead-model';

export type Level = 'hot' | 'interested' | 'neutral';
export type ClientLead = Lead & {
  level: Level; channel: string; channels: string[]; needs_reply: boolean; last_at: number; returned: boolean; how: string; unanswered: number; bot: string; todo: '' | 'hot' | 'reply' | 'overdue';
};
export type ListData = {
  client: { id: string; name: string; sites: string[]; role: 'owner' | 'staff'; site_info: { slug: string; name: string; interests: string[] }[] };
  clients: { id: string; name: string }[]; leads: ClientLead[]; total: number; cut: boolean; statuses: string[];
  counts: Record<string, number>; channels: Record<string, number>; levels: Record<string, number>; todo: { hot: number; reply: number; overdue: number };
  overview: { total: number; week: number; week_before: number; created: number[] }; retention_days: number;
};
type Group = { key: string; leads: number; hot: number; won: number };
export type InsightsData = {
  days: number; periods: number[]; leads: number; hot: number; won: number; waiting: number; by_source: Group[]; by_interest: Group[]; by_site: Group[];
  unanswered: { people: number; messages: number; interests: { key: string; people: number }[] };
};

export const LEVELS: Level[] = ['hot', 'interested', 'neutral'];
export const LEVEL: Record<string, string> = { hot: 'Hot', interested: 'Interested', neutral: 'Neutral' };
export const CHANNEL: Record<string, string> = {
  form: 'Website form', meta_ad: 'Meta ad', chat: 'Chat', whatsapp: 'WhatsApp', web_chat: 'Website chat', messenger: 'Messenger', instagram: 'Instagram', manual: 'Added by hand',
};
export const HOW: Record<string, string> = { call: 'phone call', email: 'e-mail', walk_in: 'walk-in', other: 'other' };
export const sourceName = (l: ClientLead) => (l.channels?.length ? l.channels : [l.channel || 'form'])
  .map((c) => (CHANNEL[c] || c) + (c === 'manual' && HOW[l.how] ? ` (${HOW[l.how]})` : '')).join(' + ');
