// Teacher page: requests for more of the platform, drafted by a student's AI editor (lambda/resource_requests.py,
// docs/future/ADMIN_APPROVAL_PLAN.md). One row per waiting request in the Requests tab: the goal and the reasons as quoted student
// text, each capability with its numbers now and asked, the most it can cost, and Approve, Adjust, Ask for changes, Decline.
// The student's text is only ever put in text nodes (h() never parses HTML).
import { ask, date, h, usd } from './common.js';
import { shown } from './limits.js';

const value = (p, v) => shown({ kind: 'number', value: v, unit: p.unit });

function itemLine(it) {
  const parts = it.params.filter((p) => p.asked !== null && p.asked !== undefined).map((p) => `${p.label}: ${value(p, p.current)} → ${value(p, p.asked)}`);
  const head = it.on ? it.title : `${it.title}: switch on`;
  const cost = it.est_monthly_usd !== null && it.est_monthly_usd !== undefined ? ` (at most ${usd(it.est_monthly_usd)} a month)` : '';
  return h('li', {}, `${head}${parts.length ? ` · ${parts.join(', ')}` : ''}${cost}`);
}

function quoted(label, text) {
  return text ? h('span', { class: 'small' }, h('strong', {}, `${label}: `), h('span', { class: 'quote' }, `“${text}”`)) : null;
}

/** One waiting request. `act(path, body, message)` posts and reloads (teacher.js). */
export function resourceRow(w, act) {
  const j = w.justification;
  const base = `/api/admin/tokens/${w.token_id}/resource-requests/${w.id}`;
  return h('div', { class: 'request' },
    h('span', { class: 'avatar', 'aria-hidden': 'true' }, '+'),
    h('div', { class: 'student-main' },
      h('span', { class: 'title' }, `${w.student_name || w.slug} asks for more`),
      h('span', { class: 'small muted' }, `${w.slug} · ${w.drafted_by === 'ai' ? 'drafted by their AI editor' : 'written by the student'} · ${date(w.created_at)}`),
      quoted('Goal', j.goal), quoted('Why', j.why_needed), quoted('Considered', j.alternatives), quoted('Data', j.data_touched)),
    h('div', { class: 'student-state' }, h('ul', { class: 'small', style: 'margin:0;padding-left:18px' }, w.items.map(itemLine))),
    h('div', { class: 'btns' },
      h('button', { class: 'small primary', onclick: () => approve(w, base, act) }, 'Approve…'),
      h('button', { class: 'small', onclick: () => adjust(w, base, act) }, 'Adjust…'),
      h('button', { class: 'small', onclick: () => askChanges(w, base, act) }, 'Ask for changes…'),
      h('button', { class: 'small danger', onclick: () => decline(w, base, act) }, 'Decline')));
}

async function approve(w, base, act) {
  const r = await ask({ title: `Approve for ${w.slug}`, text: `This switches on and sets: ${w.items.map((i) => i.title).join(', ')}, the same way as your own buttons. It may add cost.`,
    fields: [{ name: 'reason', label: 'Note to the student (optional)', maxlength: 300 }], confirm: 'Approve' });
  if (r) act(`${base}/approve`, { reason: r.reason }, 'Request approved');
}

/** Adjust: keep or drop each capability, lower or change each number inside its range. Nothing new can be added. */
async function adjust(w, base, act) {
  const fields = [];
  for (const it of w.items) {
    fields.push({ name: `keep:${it.capability}`, label: `${it.title}`, options: [['yes', 'Keep'], ['no', 'Leave out']], value: 'yes' });
    for (const p of it.params) {
      if (p.asked === null || p.asked === undefined) continue;
      fields.push({ name: `num:${it.capability}:${p.name}`, label: `${p.label} (${value(p, p.minimum)} to ${value(p, p.maximum)}, now ${value(p, p.current)})`,
        type: 'number', min: p.minimum, max: p.maximum, step: p.integer ? '1' : '0.01', value: p.asked, required: true });
    }
  }
  fields.push({ name: 'reason', label: 'What you changed and why (shown to the student)', maxlength: 300 });
  const r = await ask({ title: `Adjust for ${w.slug}`, text: 'The adjusted request is approved at once.', fields, confirm: 'Approve adjusted' });
  if (!r) return;
  const items = w.items.filter((it) => r[`keep:${it.capability}`] === 'yes').map((it) => ({
    capability: it.capability,
    params: Object.fromEntries(it.params.filter((p) => p.asked !== null && p.asked !== undefined).map((p) => [p.name, Number(r[`num:${it.capability}:${p.name}`])])),
  }));
  if (!items.length) { decline(w, base, act); return; }
  act(`${base}/approve`, { items, reason: r.reason }, 'Adjusted request approved');
}

async function askChanges(w, base, act) {
  const r = await ask({ title: `Ask ${w.slug} for changes`, text: 'Nothing changes. The student and their AI read your note and can send a new request.',
    fields: [{ name: 'reason', label: 'What should change', type: 'textarea', maxlength: 300, required: true }], confirm: 'Send' });
  if (r) act(`${base}/ask`, { reason: r.reason }, 'Sent back with your note');
}

async function decline(w, base, act) {
  const r = await ask({ title: `Decline for ${w.slug}`, text: 'Nothing changes.', fields: [{ name: 'reason', label: 'Reason (shown to the student, optional)', maxlength: 300 }], confirm: 'Decline', danger: true });
  if (r) act(`${base}/deny`, { reason: r.reason }, 'Request declined');
}
