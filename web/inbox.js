// The teacher's Inbox: everything that waits on the teacher, in one list (the Inbox spec, decisions S1 to S8).
// Pure functions only (no page, no network), so the merge and the filter are tested without a browser (tests/test_inbox_pages.mjs).
// The page merges the lists it already loads (S1 A): more time, a setting, extras, new projects or joins, a student's Make live waiting for
// the teacher's approval (the projects list, dev and prod plan step 4), and open portal feedback.

/** The kinds, in the order of the filter chips. `request` is false for feedback: the Inbox count counts requests only (S6 A). */
export const INBOX_KINDS = [
  { key: 'time', label: 'More time', request: true },
  { key: 'setting', label: 'Settings', request: true },
  { key: 'extras', label: 'Extras', request: true },
  { key: 'project', label: 'New projects', request: true },
  { key: 'live', label: 'Make live', request: true },
  { key: 'feedback', label: 'Feedback', request: false },
];

const seconds = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/**
 * One list of what waits on the teacher, oldest first (S5 A). Answered items are left out (S7 A).
 * Each row: { key, kind, who, slug, what, at, source } where `source` is the original item, for the page to draw its own row and buttons.
 */
export function inboxItems({ regen = [], limits = [], extras = [], access = [], live = [], feedback = [] } = {}) {
  const rows = [];
  for (const t of regen) {
    if (t?.regen?.state !== 'pending') continue;
    rows.push({ key: `time:${t.id}`, kind: 'time', who: t.student_name || t.slug, slug: t.slug, what: 'More time', at: seconds(t.regen.requested_at), source: t });
  }
  for (const w of limits) {
    if (!w?.request) continue;
    rows.push({ key: `setting:${w.request.id}`, kind: 'setting', who: w.student_name || w.slug, slug: w.slug, what: w.label || 'A setting', at: seconds(w.request.created_at), source: w });
  }
  for (const w of extras) {
    if (!w) continue;
    rows.push({ key: `extras:${w.id}`, kind: 'extras', who: w.student_name || w.slug, slug: w.slug, what: 'Extras', at: seconds(w.created_at), source: w });
  }
  for (const r of access) {
    if (r?.state !== 'pending') continue;
    const who = r.requester?.name || r.requester?.email || 'Someone';
    const what = r.kind === 'new_site' ? 'A new site' : `Join ${r.requested?.project || 'a project'}`;
    rows.push({ key: `project:${r.id}`, kind: 'project', who, slug: r.requested?.slug || '', what, at: seconds(r.created_at), source: r });
  }
  for (const t of live) {
    const request = t?.release?.request;
    if (!request) continue;
    rows.push({ key: `live:${t.id}`, kind: 'live', who: t.student_name || t.slug, slug: t.slug, what: 'Make live', at: seconds(request.at), source: t });
  }
  for (const f of feedback) {
    if (!f || f.done) continue;
    const who = f.kind === 'student' ? (f.student_name || f.slug) : 'Portal visitor';
    rows.push({ key: `feedback:${f.id}`, kind: 'feedback', who, slug: f.slug || '', what: f.summary || 'Feedback', at: seconds(f.created_at), source: f });
  }
  return rows.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

/** The rows of one kind; 'all' (or nothing) keeps them all. */
export function filterInbox(rows, kind = 'all') {
  return kind && kind !== 'all' ? rows.filter((r) => r.kind === kind) : rows;
}

/** Counts for the tab badge and the chips: requests (the badge), feedback (its own small number) and each kind. */
export function inboxCounts(rows) {
  const byKind = Object.fromEntries(INBOX_KINDS.map((k) => [k.key, 0]));
  for (const r of rows) byKind[r.kind] = (byKind[r.kind] || 0) + 1;
  const requests = INBOX_KINDS.filter((k) => k.request).reduce((sum, k) => sum + byKind[k.key], 0);
  return { requests, feedback: byKind.feedback, all: rows.length, byKind };
}
