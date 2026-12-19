// Visitor feedback from the Feedback button on users' sites (lambda/site_feedback.py): the item type, the CSV the Download button saves
// (the same columns as the classic page's site_feedback.js) and the filters. The owner's Feedback area uses these too.
export type SiteFeedback = { id: string; slug?: string; student_name?: string; token_id?: string; type?: string; area?: string; summary: string; details?: string;
  created_at: number; done?: boolean; context?: { path?: string; viewport?: string; lang?: string; kit?: string } };
export type SiteFeedbackList = { enabled?: boolean; open: number; items: SiteFeedback[] };
export const FEEDBACK_TYPES = ['bug', 'idea', 'ux', 'other'] as const;

/** One CSV cell: quoted, and a leading = + - @ (or tab, CR) is defused so a spreadsheet never runs it as a formula. */
export function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const iso = (epoch?: number) => (epoch ? new Date(epoch * 1000).toISOString().replace('.000Z', 'Z') : '');

export function feedbackCsv(items: SiteFeedback[], typeLabel: (type?: string) => string) {
  const head = ['created_at', 'site', 'user', 'type', 'area', 'summary', 'details', 'page', 'window', 'language', 'kit', 'status'];
  const rows = items.map((i) => [iso(i.created_at), i.slug, i.student_name, typeLabel(i.type), i.area, i.summary, i.details,
    i.context?.path, i.context?.viewport, i.context?.lang, i.context?.kit, i.done ? 'done' : 'open']);
  return `${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function filterFeedback(items: SiteFeedback[], { type = '', slug = '', state = 'open', q = '' } = {}) {
  const words = q.trim().toLowerCase();
  return items.filter((i) => (!type || i.type === type) && (!slug || i.slug === slug)
    && (state === 'all' || (state === 'done' ? i.done : !i.done))
    && (!words || `${i.summary} ${i.details ?? ''} ${i.area ?? ''}`.toLowerCase().includes(words)));
}

/** Saves text as a CSV file; the byte-order mark makes Excel read Hindi correctly. */
export function saveCsv(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
