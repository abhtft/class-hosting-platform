// Teacher page: an app's AWS extras after approval (lambda/grant_lifecycle.py, docs/future/ADMIN_APPROVAL_PLAN.md phase R3).
// One section in the project drawer: the month's spend against the cap, each granted extra with its end date and state, and the buttons
// Pause / Resume, End date, Monthly cap, Move back to a normal app, and the audit lines of this project. Only text nodes (h() never parses HTML).
import { ask, date, h, now, usd } from './common.js';

const WHY = { cap: 'paused: monthly cap reached', expired: 'ended', teacher: 'paused by you' };
const TITLE = { queue: 'Message queue', schedule: 'Timetable (schedule)' };

/** Seconds for "N days from now". */
const inDays = (n) => now() + Math.round(Number(n)) * 86400;

export function extrasSection(t, { call, act, btn }) {
  const x = t.aws_extras;
  if (!x) return null;
  const base = `/api/admin/tokens/${t.id}/extras`;
  const rows = x.grants.map((g) => {
    const state = g.paused ? WHY[g.paused] || 'paused' : 'running';
    return h('li', { class: 'extra-row' },
      h('strong', {}, TITLE[g.capability] || g.capability), ` · ${state} · ends ${date(g.expires_at)}`,
      h('span', { class: 'btns' },
        g.paused ? btn('Resume', () => act(`${base}/resume`, { capability: g.capability }, 'Resumed'))
          : btn('Pause', () => act(`${base}/pause`, { capability: g.capability }, 'Paused')),
        btn('End date…', () => endDate(g))));
  });
  async function endDate(g) {
    const r = await ask({ title: `End date of the ${TITLE[g.capability] || g.capability}`, text: 'Days from today until it ends.',
      fields: [{ name: 'days', label: 'Days from today', type: 'number', value: 30, min: 1, max: 365, required: true }], confirm: 'Save' });
    if (r) act(`${base}/limits`, { capability: g.capability, expires_at: inDays(r.days) }, 'End date saved');
  }
  async function cap() {
    const r = await ask({ title: `Monthly cap for ${t.slug}`, text: 'The most the AWS extras of this app may cost in a month. At 80 percent you are e-mailed; at 100 percent the queue is paused.',
      fields: [{ name: 'usd', label: 'Cap (USD)', type: 'number', value: x.cap_usd, min: 0, max: 1000, step: 0.5, required: true }], confirm: 'Save' });
    if (r) act(`${base}/limits`, { monthly_cap_usd: Number(r.usd) }, 'Cap saved');
  }
  async function moveBack() {
    const r = await ask({ title: `Move ${t.slug} back to a normal app`, danger: true, confirm: 'Move back',
      text: 'Its queue (and any messages in it) and its schedule are deleted, and its backend goes back to the shared role. The site and the student’s data stay.' });
    if (r) act(`${base}/move-back`, { confirm: true }, 'Moved back');
  }
  async function audit() {
    try {
      const all = (await call('/api/admin/grants/audit')).events.filter((e) => e.slug === t.slug);
      const body = all.length ? h('ul', { style: 'padding-left:18px;margin:0' }, all.map((e) => h('li', { class: 'small' },
        `${date(e.at)} · ${e.event.replaceAll('_', ' ')} · by ${e.by}${e.details?.capability ? ` · ${e.details.capability}` : ''}${e.details?.reason ? ` · ${e.details.reason}` : ''}`)))
        : h('p', { class: 'small muted' }, 'Nothing yet.');
      const dialog = h('dialog', {}, h('h2', {}, `Decisions for ${t.slug}`), body,
        h('div', { class: 'btns' }, h('button', { onclick: () => dialog.close() }, 'Close')));
      dialog.addEventListener('close', () => dialog.remove());
      document.body.append(dialog);
      dialog.showModal();
    } catch (e) { /* the page's own error line shows API errors */ }
  }
  return h('section', { class: 'feature on' },
    h('h3', {}, 'AWS extras'),
    h('p', { class: 'small muted', style: 'margin:0' }, `This month: ${usd(x.spent_usd)} of ${usd(x.cap_usd)} (queue requests; an upper bound).`),
    h('ul', { style: 'padding-left:18px;margin:4px 0' }, rows),
    h('div', { class: 'btns' }, btn('Monthly cap…', cap), btn('Decisions…', audit), btn('Move back…', moveBack, 'danger')));
}
