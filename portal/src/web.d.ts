// Types for the classic page's pure modules that the new portal reuses as they are (one source of truth for the Inbox and the project order).
declare module '@web/inbox.js' {
  export type InboxKind = 'time' | 'setting' | 'extras' | 'project' | 'live' | 'feedback';
  export type InboxRow = { key: string; kind: InboxKind; who: string; slug: string; what: string; at: number; source: any };
  export const INBOX_KINDS: { key: InboxKind; label: string; request: boolean }[];
  export function inboxItems(lists: { regen?: unknown[]; limits?: unknown[]; extras?: unknown[]; access?: unknown[]; live?: unknown[]; feedback?: unknown[] }): InboxRow[];
  export function filterInbox(rows: InboxRow[], kind?: string): InboxRow[];
  export function inboxCounts(rows: InboxRow[]): { requests: number; feedback: number; all: number; byKind: Record<InboxKind, number> };
}
declare module '@web/cards.js' {
  type Project = { id: string; slug?: string; student_name?: string; status?: string; warn_at?: number; expires_at?: number; created_at?: number; last_deploy_at?: number; regen?: { state?: string } | null };
  export const FILTERS: [string, string][];
  export const SORTS: [string, string][];
  export function activity(t: Project): number;
  export function waitingIds(...lists: unknown[][]): Set<string>;
  export function filterProjects<T extends Project>(list: T[], options?: { q?: string; filter?: string; now?: number; waiting?: Set<string> }): T[];
  export function sortProjects<T extends Project>(list: T[], sort?: string): T[];
}
declare module '@web/usage.js' {
  type Meter = { used: number; limit: number; period: string; percent: number };
  type AiMeter = { spent: number; cap: number; period: string; percent: number };
  export type UsageRow = { id: string; slug: string; name: string; status: string; runs: Meter | null; ai: AiMeter | null; worst: number };
  export type UsageTotals = { students: number; backendOn: number; runsUsed: number; runsAllowed: number; aiOn: number; aiSpent: number; aiCaps: Record<'day' | 'month' | 'total', number>; attention: number };
  export const percentOf: (used: number, limit: number) => number;
  export function classUsage(tokens: unknown[]): { rows: UsageRow[]; totals: UsageTotals };
  export function capsText(caps: Record<string, number>, usd: (n: number) => string): string;
}
