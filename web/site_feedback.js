// The Feedback form on student sites (lambda/site_feedback.py): the teacher's per-project switch (on by default), the teacher's inbox of
// every site's messages with filters and a CSV download, and the student's own list. No dependencies, no build step.
import { date, h, toast } from './common.js';

export const TYPE_LABEL = { bug: 'Problem', idea: 'Idea', ux: 'Design', other: 'Other' };

/** One cell of a CSV file: quoted, and a leading = + - @ (or tab, CR) is defused so a spreadsheet never runs it as a formula. */
export function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const iso = (epoch) => (epoch ? new Date(epoch * 1000).toISOString().replace('.000Z', 'Z') : '');

/** The CSV text for a list of site feedback items (what the Download button saves). */
export function feedbackCsv(items) {
  const head = ['created_at', 'site', 'student', 'type', 'area', 'summary', 'details', 'page', 'window', 'language', 'kit', 'status'];
  const rows = items.map((i) => [iso(i.created_at), i.slug, i.student_name, TYPE_LABEL[i.type] || 'Other', i.area, i.summary, i.details,
    i.context?.path, i.context?.viewport, i.context?.lang, i.context?.kit, i.done ? 'done' : 'open']);
  return `${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Items that pass the filters: type, site, open/done, and words in the summary, details or area. */
export function filterFeedback(items, { type = '', slug = '', state = 'open', q = '' } = {}) {
  const words = q.trim().toLowerCase();
  return items.filter((i) => (!type || i.type === type) && (!slug || i.slug === slug)
    && (state === 'all' || (state === 'done' ? i.done : !i.done))
    && (!words || `${i.summary} ${i.details} ${i.area}`.toLowerCase().includes(words)));
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob(['﻿', text], { type: 'text/csv;charset=utf-8' })); // the BOM makes Excel read Hindi correctly
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function contextText(c) {
  if (!c) return '';
  return [c.path && `Page ${c.path}`, c.viewport && c.viewport.replace('x', '×'), c.lang, c.kit && `kit ${c.kit}`].filter(Boolean).join(' · ');
}

/** One message, for the teacher (with the site) or the student (without). */
export function siteFeedbackRow(item, { withSite = true, onDone, onOpenSite } = {}) {
  const meta = [withSite ? (item.student_name ? `${item.student_name} (${item.slug})` : item.slug) : null, item.area || null, date(item.created_at)].filter(Boolean).join(' · ');
  return h('div', { class: 'feedback-item' },
    h('div', { class: 'student-main' },
      h('div', {}, h('span', { class: `fb-type fb-${item.type || 'other'}` }, TYPE_LABEL[item.type] || 'Other'), ' ',
        h('span', { class: 'title' }, item.summary), ' ',
        item.done ? h('span', { class: 'pill offline' }, 'Done') : h('span', { class: 'pill warn' }, 'Open')),
      h('div', { class: 'small muted' }, meta),
      item.details ? h('p', { class: 'feedback-msg' }, item.details) : null,
      item.context ? h('div', { class: 'small muted' }, contextText(item.context)) : null),
    h('div', { class: 'btns' },
      onOpenSite && item.token_id ? h('button', { class: 'small', onclick: () => onOpenSite(item.token_id) }, 'Open project') : null,
      onDone ? h('button', { class: `small ${item.done ? '' : 'primary'}`, onclick: () => onDone(item) }, item.done ? 'Reopen' : 'Mark done') : null));
}

/**
 * The "Site feedback" part of the teacher's Feedback tab. load() fetches every site's messages; view() draws the filters, the list and
 * the Download CSV button. Filters live here, so they survive a redraw.
 */
export function createSiteFeedbackSection({ call, render, openDrawer }) {
  let data = null;
  let error = '';
  const filters = { type: '', slug: '', state: 'open', q: '' };

  async function load() {
    try {
      data = await call('/api/admin/site-feedback');
      error = '';
    } catch (e) {
      error = e.message;
    }
  }

  async function setDone(item) {
    try {
      await call(`/api/admin/site-feedback/${item.id}/done`, { method: 'POST', body: { done: !item.done } });
      toast(item.done ? 'Reopened' : 'Marked done');
      await load();
      render();
    } catch (e) {
      toast(e.message);
    }
  }

  function view() {
    const out = [h('h3', { class: 'section-title', style: 'padding:12px 16px 4px;margin:0' }, `Site feedback${data ? ` · ${data.open} open` : ''}`),
      h('p', { class: 'privacy small muted' }, 'What visitors sent with the Feedback button on the students’ sites (kit 2.21 and later). Each project’s Feedback switch in its details turns the button off. Kept 180 days.')];
    if (error) return [...out, h('div', { class: 'empty' }, `Could not load site feedback: ${error}`)];
    if (!data) return [...out, h('div', { class: 'empty' }, 'Loading site feedback…')];
    const sites = [...new Map(data.items.map((i) => [i.slug, i.student_name || i.slug])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const shown = filterFeedback(data.items, filters);
    const select = (key, label, options) => h('label', { class: 'small' }, `${label} `,
      h('select', { onchange: (e) => { filters[key] = e.target.value; render(); } }, ...options.map(([value, text]) => h('option', { value, selected: filters[key] === value }, text))));
    const search = h('input', { type: 'search', placeholder: 'Search words', value: filters.q, 'aria-label': 'Search the feedback',
      onkeydown: (e) => { if (e.key === 'Enter') { filters.q = e.target.value; render(); } }, onchange: (e) => { filters.q = e.target.value; render(); } });
    out.push(h('div', { class: 'btns', style: 'padding:4px 16px 8px;flex-wrap:wrap;align-items:center' },
      select('state', 'Show', [['open', 'Open'], ['done', 'Done'], ['all', 'All']]),
      select('type', 'Type', [['', 'Any type'], ...Object.entries(TYPE_LABEL)]),
      select('slug', 'Site', [['', 'All sites'], ...sites]),
      search,
      h('button', { class: 'small', disabled: !shown.length, onclick: () => download(`site-feedback-${new Date().toISOString().slice(0, 10)}.csv`, feedbackCsv(shown)) }, `Download CSV (${shown.length})`)));
    if (!data.items.length) out.push(h('div', { class: 'empty' }, 'No site feedback yet.'));
    else if (!shown.length) out.push(h('div', { class: 'empty' }, 'Nothing matches these filters.'));
    else for (const item of shown) out.push(siteFeedbackRow(item, { onDone: setDone, onOpenSite: openDrawer }));
    return out;
  }

  return { load, view, open: () => data?.open || 0 };
}

/** The project's Feedback switch in the teacher drawer (on by default). */
export function siteFeedbackFeature(t, { live, call, reload, feature, openTab }) {
  const f = t.site_feedback || { enabled: true };
  const toggle = async () => {
    try {
      await call(`/api/admin/tokens/${t.id}/site-feedback`, { method: 'POST', body: { enabled: !f.enabled } });
      toast(f.enabled ? `Feedback button off for ${t.slug}` : `Feedback button on for ${t.slug}`);
      await reload();
    } catch (e) {
      toast(e.message);
    }
  };
  return feature({ title: 'Feedback button', hint: f.enabled ? 'Visitors can send feedback; it shows in your Feedback tab' : 'Off: the site shows no Feedback button',
    on: !!f.enabled, disabled: !live, onToggle: toggle,
    body: [h('p', { class: 'privacy small muted' }, 'A styled form on the site (type, part of the site, summary, details). It works without a backend or class storage. Turning it off hides the button within a minute; messages already sent stay.'),
      openTab ? h('div', { class: 'btns' }, h('button', { class: 'small', onclick: openTab }, 'Open Feedback tab')) : null] });
}

/** The student's own site's feedback (student page). */
export function studentSiteFeedback({ data, onDone }) {
  if (!data) return h('p', { class: 'small muted' }, 'Loading…');
  const head = h('p', { class: 'small muted', style: 'margin:0 0 8px' }, data.enabled
    ? 'What visitors sent with the Feedback button on your site. Your teacher sees it too. Kept 180 days.'
    : 'Your teacher has switched the Feedback button off for your site. Messages sent before stay here.');
  if (!data.items.length) return h('div', {}, head, h('div', { class: 'empty' }, 'No feedback from visitors yet.'));
  return h('div', {}, head, h('div', { class: 'btns', style: 'margin-bottom:8px' }, h('button', { class: 'small', onclick: () => download('my-site-feedback.csv', feedbackCsv(data.items)) }, 'Download CSV')),
    ...data.items.map((item) => siteFeedbackRow(item, { withSite: false, onDone })));
}

let studentShownFor = null;

/** The student page's card: draws once per project (Refresh redraws), then lets the student mark a message done. */
export async function renderStudentSiteFeedback(box, token, { call }) {
  if (!token.site_feedback?.available) {
    box.classList.add('hidden');
    studentShownFor = null;
    return;
  }
  box.classList.remove('hidden');
  if (studentShownFor === token.id) return;
  studentShownFor = token.id;
  const draw = async () => {
    box.replaceChildren(h('h2', {}, 'Feedback from your site’s visitors'), h('p', { class: 'muted' }, 'Loading…'));
    let data;
    try {
      data = await call('/api/student/site-feedback');
    } catch (e) {
      box.replaceChildren(h('h2', {}, 'Feedback from your site’s visitors'), h('p', { class: 'error' }, e.message));
      return;
    }
    const onDone = async (item) => {
      try {
        await call(`/api/student/site-feedback/${item.id}/done`, { method: 'POST', body: { done: !item.done } });
        await draw();
      } catch (e) {
        toast(e.message);
      }
    };
    box.replaceChildren(h('h2', {}, `Feedback from your site’s visitors${data.open ? ` · ${data.open} open` : ''}`), studentSiteFeedback({ data, onDone }),
      h('div', { class: 'btns' }, h('button', { class: 'small', onclick: draw }, 'Refresh')));
  };
  await draw();
}
