// The student's own lead numbers (docs/LEADS.md): shown only when the teacher switched the lead card on for this project. Contacts are masked
// unless the teacher chose to show them; the teacher sets each lead's status.
import { date, fill, h } from './common.js';

let shownFor = null;

export async function renderLeads(box, token, { call }) {
  if (!token.leads?.available || !token.leads.enabled) {
    box.classList.add('hidden');
    shownFor = null;
    return;
  }
  box.classList.remove('hidden');
  const key = `${token.id}:${token.leads.unmask}`;
  if (shownFor === key) return; // drawn already; the student presses Refresh for newer numbers
  shownFor = key;
  await draw(box, call);
}

async function draw(box, call) {
  fill(box, h('h2', {}, 'Leads from your site'), h('p', { class: 'muted' }, 'Loading…'));
  let d;
  try {
    d = await call('/api/student/leads');
  } catch (e) {
    fill(box, h('h2', {}, 'Leads from your site'), h('p', { class: 'error' }, e.message));
    return;
  }
  if (!d.enabled) return fill(box, h('h2', {}, 'Leads from your site'), h('p', { class: 'muted' }, 'The lead card is off for your site.'));
  const max = Math.max(1, ...d.last14);
  const bars = h('div', { class: 'small muted', 'aria-label': 'Leads per day, last 14 days', style: 'display:flex;gap:3px;align-items:flex-end;height:40px;margin:6px 0' },
    d.last14.map((n, i) => h('span', { title: `${n} lead${n === 1 ? '' : 's'}, ${13 - i} day${13 - i === 1 ? '' : 's'} ago`, style: `flex:1;background:var(--accent, #1d4ed8);opacity:${n ? 1 : 0.15};height:${Math.max(4, (n / max) * 40)}px;border-radius:2px` })));
  const sources = Object.entries(d.sources).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(' · ');
  const rows = d.leads.map((l) => h('li', {}, h('strong', {}, l.name || '—'), ` · ${[l.phone, l.email].filter(Boolean).join(' · ')} · ${(l.interests || []).join(', ') || 'no choice'} · ${l.status} · `, h('span', { class: 'muted' }, date(l.created_at))));
  fill(box,
    h('h2', {}, 'Leads from your site'),
    h('p', { class: 'muted' }, `${d.total} lead${d.total === 1 ? '' : 's'} so far · ${d.statuses.new} new · ${d.statuses.contacted} contacted · ${d.statuses.won} won. Your teacher follows them up.`),
    bars,
    sources ? h('p', { class: 'small muted' }, `Where they came from: ${sources}. Add ?utm_source=…&utm_campaign=… to the links you share to see which one works.`) : null,
    rows.length ? h('ul', { class: 'small' }, rows) : h('p', { class: 'small muted' }, 'No leads yet. The card appears in the corner of your site; a form with data-lead opens it too.'),
    h('p', { class: 'small muted' }, d.unmasked ? 'Contacts are shown in full: keep them private.' : 'Contacts are partly hidden. Only your teacher sees them in full.'),
    h('div', { class: 'btns' }, h('button', { class: 'small', onclick: () => draw(box, call) }, 'Refresh')));
}
