// What /api/client/* sends, and the words the client app uses for it.
import { CHANNEL, LEVEL } from '@/lib/lead-words';
import type { Lead, Taps } from '@/lib/lead-model';

export type Level = 'hot' | 'interested' | 'neutral';
export type ClientLead = Lead & {
  level: Level; channel: string; channels: string[]; needs_reply: boolean; last_at: number; returned: boolean; how: string; unanswered: number; bot: string; todo: '' | 'missed' | 'hot' | 'reply' | 'overdue' | 'new';
};
export type ListData = {
  client: { id: string; name: string; sites: string[]; role: 'owner' | 'staff'; site_info: { slug: string; name: string; interests: string[]; url?: string; preview_url?: string }[]; links?: { title: string; url: string }[] };
  clients: { id: string; name: string }[]; leads: ClientLead[]; total: number; cut: boolean; statuses: string[];
  counts: Record<string, number>; channels: Record<string, number>; levels: Record<string, number>; todo: { missed?: number; hot: number; reply: number; overdue: number; new: number };
  overview: { total: number; week: number; week_before: number; created: number[] }; retention_days: number; taps?: Taps;
};
type Group = { key: string; leads: number; hot: number; won: number };
export type InsightsData = {
  days: number; periods: number[]; leads: number; hot: number; won: number; waiting: number; by_source: Group[]; by_interest: Group[]; by_site: Group[];
  unanswered: { people: number; messages: number; interests: { key: string; people: number }[] };
};

export { CHANNEL, LEVEL };
export const LEVELS: Level[] = ['hot', 'interested', 'neutral'];
export const HOW: Record<string, string> = { call: 'phone call', email: 'e-mail', walk_in: 'walk-in', other: 'other' };
export const sourceName = (l: ClientLead) => (l.channels?.length ? l.channels : [l.channel || 'form'])
  .map((c) => (CHANNEL[c] || c) + (c === 'manual' && HOW[l.how] ? ` (${HOW[l.how]})` : '')).join(' + ');
