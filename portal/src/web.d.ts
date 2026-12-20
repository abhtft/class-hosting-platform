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
declare module '@web/updates.js' {
  export const LATEST_KEY: string;
  export const DISMISS_KEY: string;
  export type PortalVersionInfo = { platform: string; repo: string; notices: boolean; previous: string };
  export type LatestRelease = { version: string; name: string; notes: string; url: string };
  export type KitInfo = { version?: string; released?: boolean } | null | undefined;
  export function validVersion(v: unknown): v is string;
  export function validRepo(r: unknown): r is string;
  export function portalVersion(file: unknown): PortalVersionInfo | null;
  export function parseRelease(json: unknown): LatestRelease | null;
  export function cachedRelease(raw: unknown, repo: string, nowMs: number): LatestRelease | { none: true } | null;
  export function notesText(notes: unknown, max?: number): string;
  export function homeCard(opts: { info: PortalVersionInfo | null; release: LatestRelease | null; hidden?: string; today?: string }): {
    security: boolean; version: string; current: string; hideKey: string; commands: { upgrade: string; goBack: string };
  } | null;
  export function newestKit(index: unknown): string;
  export function kitStatus(kit: KitInfo, newest: string): { state: 'unknown' | 'development' | 'behind' | 'current'; text: string };
  export function kitPullRequests(repoBase: string): string;
  export function dayOf(date?: Date): string;
  export function isNewer(a: string, b: string): boolean;
  export function isSecurity(release: LatestRelease | null): boolean;
  export function teacherCommands(repo: string, o?: { latest?: string; previous?: string }): { upgrade: string; goBack: string };
}
declare module '@web/check.js' {
  export type CheckItem = { path: string; file?: File; skipped?: boolean };
  export type Check = { level: 'ok' | 'warn' | 'error'; text: string };
  export const LIMITS: { files: number; unzippedBytes: number; zipBytes: number };
  export const skippedFolders: string[];
  export function analyze(items: CheckItem[]): Promise<{ ok: boolean; root: string | null; files: { path: string; file: File }[]; count: number; totalBytes: number; checks: Check[] }>;
}
declare module '@web/zip.js' {
  export function buildZip(entries: { path: string; file: File }[], onProgress?: (done: number, total: number) => void): Promise<Blob>;
}
declare module '@web/backend-check.js' {
  export const BACKEND_LIMITS: { files: number; unzippedBytes: number; zipBytes: number };
  export function analyzeBackend(items: { path: string; file: File }[]): { ok: boolean; files: { path: string; file: File }[]; checks: { level: 'ok' | 'warn' | 'error'; text: string }[] };
}
