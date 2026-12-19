// Teacher page: requests for more of the platform, drafted by a student's AI editor (lambda/resource_requests.py,
// docs/future/ADMIN_APPROVAL_PLAN.md). One row per waiting request in the Requests tab: the goal and the reasons as quoted student
// text, each capability with its numbers now and asked, the most it can cost, and Approve, Adjust, Ask for changes, Decline.
// The student's text is only ever put in text nodes (h() never parses HTML).
import { ask, byLabel, date, h, usd } from './common.js';
import { shown } from './limits.js';

const value = (p, v) => shown({ kind: 'number', value: v, unit: p.unit });

function itemLine(it) {
  if (it.kind === 'proposal' && it.proposal) {
    return h('li', {}, 'Proposal (not in the catalogue, creates nothing): ', h('span', { class: 'quote' }, `“${it.proposal.service}: ${it.proposal.what}”`));
  }
  const parts = it.params.filter((p) => p.asked !== null && p.asked !== undefined).map((p) => `${p.label}: ${value(p, p.current)} → ${value(p, p.asked)}`);
  const head = it.on ? it.title : `${it.title}: switch on`;
  const cost = it.est_monthly_usd !== null && it.est_monthly_usd !== undefined ? ` (at most ${usd(it.est_monthly_usd)} a month)` : '';
  return h('li', {}, `${head}${parts.length ? ` · ${parts.join(', ')}` : ''}${cost}`);
}

/** The plan of an app's own AWS stack (provisioner.py): what CloudFormation will do and what the app may then do. */
function planBlock(p) {
  if (!p) return null;
  if (p.status === 'creating') return h('span', { class: 'small muted' }, 'AWS plan: being prepared… (look again in a few seconds)');
  if (p.status === 'failed') return h('span', { class: 'small' }, `AWS plan failed: ${p.error}`);
  const changes = p.no_change ? [h('li', {}, 'No AWS change (already in place)')]
    : p.changes.map((c) => h('li', {}, `${c.action} ${c.type} (${c.id})${c.replacement === 'True' ? ' — replaces it' : ''}`));
  return h('div', { class: 'small' },
    h('strong', {}, `AWS plan ${p.plan_id || ''} on ${p.stack}`),
    h('ul', { style: 'margin:2px 0;padding-left:18px' }, changes),
    p.permissions.length ? h('span', { class: 'muted' }, `The app may then: ${p.permissions.join(' ')}`) : null,
    p.problems.length ? h('div', { class: 'bad' }, `Blocked: ${p.problems.join('; ')}`) : null);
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
      h('span', { class: 'small muted' }, `${w.slug} · ${{ ai: 'drafted by their AI editor', teacher: 'added by you' }[w.drafted_by] || 'written by the user'} · ${date(w.created_at)}`),
      quoted('Goal', j.goal), quoted('Why', j.why_needed), quoted('Considered', j.alternatives), quoted('Data', j.data_touched)),
    h('div', { class: 'student-state' }, h('ul', { class: 'small', style: 'margin:0;padding-left:18px' }, w.items.map(itemLine)), planBlock(w.plan)),
    w.state === 'provisioning'
      ? h('div', { class: 'btns' }, h('span', { class: 'small muted' }, 'Approved: AWS is creating it…'))
      : h('div', { class: 'btns' },
      h('button', { class: 'small primary', disabled: waitingPlan(w) ? true : null, onclick: () => approve(w, base, act) }, 'Approve…'),
      h('button', { class: 'small', onclick: () => adjust(w, base, act) }, 'Adjust…'),
      h('button', { class: 'small', onclick: () => askChanges(w, base, act) }, 'Ask for changes…'),
      h('button', { class: 'small danger', onclick: () => decline(w, base, act) }, 'Decline')));
}

const waitingPlan = (w) => Boolean(w.plan && (w.plan.status !== 'ready' || w.plan.problems.length));

async function approve(w, base, act) {
  const aws = w.plan ? ` and runs AWS plan ${w.plan.plan_id} exactly as shown (it creates resources in your account)` : '';
  const r = await ask({ title: `Approve for ${w.slug}`, text: `This switches on and sets: ${w.items.map((i) => i.title).join(', ')}, the same way as your own buttons${aws}. It may add cost.`,
    fields: [{ name: 'reason', label: 'Note to the user (optional)', maxlength: 300 }], confirm: 'Approve' });
  if (r) act(`${base}/approve`, { reason: r.reason, ...(w.plan ? { plan_id: w.plan.plan_id } : {}) }, w.plan ? 'Approved: AWS is creating it' : 'Request approved');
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
  fields.push({ name: 'reason', label: 'What you changed and why (shown to the user)', maxlength: 300 });
  const text = w.plan ? 'A change to the AWS part makes a new plan: look at it, then Approve. Other changes are approved at once.' : 'The adjusted request is approved at once.';
  const r = await ask({ title: `Adjust for ${w.slug}`, text, fields, confirm: w.plan ? 'Adjust' : 'Approve adjusted' });
  if (!r) return;
  const items = w.items.filter((it) => r[`keep:${it.capability}`] === 'yes').map((it) => ({
    capability: it.capability,
    params: Object.fromEntries(it.params.filter((p) => p.asked !== null && p.asked !== undefined).map((p) => [p.name, Number(r[`num:${it.capability}:${p.name}`])])),
  }));
  if (!items.length) { decline(w, base, act); return; }
  act(`${base}/approve`, { items, reason: r.reason, ...(w.plan ? { plan_id: w.plan.plan_id } : {}) }, w.plan ? 'Adjusted (look at the new plan if there is one)' : 'Adjusted request approved');
}

async function askChanges(w, base, act) {
  const r = await ask({ title: `Ask ${w.slug} for changes`, text: 'Nothing changes. The user and their AI read your note and can send a new request.',
    fields: [{ name: 'reason', label: 'What should change', type: 'textarea', maxlength: 300, required: true }], confirm: 'Send' });
  if (r) act(`${base}/ask`, { reason: r.reason }, 'Sent back with your note');
}

async function decline(w, base, act) {
  const r = await ask({ title: `Decline for ${w.slug}`, text: 'Nothing changes.', fields: [{ name: 'reason', label: 'Reason (shown to the user, optional)', maxlength: 300 }], confirm: 'Decline', danger: true });
  if (r) act(`${base}/deny`, { reason: r.reason }, 'Request declined');
}

// ---------------------------------------------------------------- granted AWS extras (lambda/extras.py, phase R3)

const pct = (spend, cap) => (cap > 0 ? Math.min(999, Math.round((spend / cap) * 100)) : 0);

/** One app with granted extras: each extra with Pause / Resume / Revoke, the month's spend against its cap, Set cap, Move back to user. */
function extrasApp(a, act) {
  const base = `/api/admin/tokens/${a.token_id}`;
  const rows = a.grants.map((g) => h('li', {},
    `${g.title}${Object.keys(g.params).length ? ` (${Object.entries(g.params).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}`,
    g.paused ? h('span', { class: 'bad' }, ` · ${g.paused_text}`) : h('span', { class: 'muted' }, ' · on'), ' ',
    g.paused
      ? h('button', { class: 'small', onclick: () => act(`${base}/extras/${g.capability}/resume`, {}, `${g.title} resumed`) }, 'Resume')
      : h('button', { class: 'small', onclick: () => act(`${base}/extras/${g.capability}/pause`, {}, `${g.title} paused`) }, 'Pause'), ' ',
    h('button', { class: 'small danger', onclick: () => revoke(a, g, base, act) }, 'Revoke…')));
  const s = a.spend;
  return h('div', { class: 'request' },
    h('span', { class: 'avatar', 'aria-hidden': 'true' }, '☁'),
    h('div', { class: 'student-main' },
      h('span', { class: 'title' }, `${a.student_name || a.slug} · ${a.category} app`),
      h('span', { class: 'small muted' }, `${a.slug} · stack ${a.stack || '—'}${a.pending ? ' · change waiting (AWS busy, retried daily)' : ''}${a.removing ? ' · removal waiting' : ''}`)),
    h('div', { class: 'student-state' },
      h('ul', { class: 'small', style: 'margin:0;padding-left:18px' }, rows),
      h('span', { class: 'small' }, `This month: about ${usd(s.usd)} of ${usd(s.cap_usd)}${s.cap_is_default ? ' (platform default)' : ''} · ${pct(s.usd, s.cap_usd)}%`),
      s.measured_at ? h('span', { class: 'small muted' }, ` · measured ${date(s.measured_at)}`) : null),
    h('div', { class: 'btns' },
      h('button', { class: 'small', onclick: () => setCap(a, base, act) }, 'Set cap…'),
      h('button', { class: 'small danger', onclick: () => moveToUser(a, base, act) }, 'Move back to user app…')));
}

async function revoke(a, g, base, act) {
  const kept = ['table', 'bucket'].includes(g.capability) ? ' The data is kept in your AWS account (delete it from the terminal if it is not needed).' : '';
  const lost = g.capability === 'queue' ? ' The queue is deleted with any messages still in it.' : '';
  const r = await ask({ title: `Revoke ${g.title} from ${a.slug}`, text: `The app loses it now and its variable is removed.${lost}${kept} The user can ask again with a new request.`, confirm: 'Revoke', danger: true });
  if (r) act(`${base}/extras/${g.capability}/revoke`, {}, `${g.title} revoked`);
}

async function setCap(a, base, act) {
  const r = await ask({ title: `Monthly cap for ${a.slug}`, text: 'The most this app\'s AWS extras may cost in a calendar month. Empty = the platform default. Raising it above this month\'s spend resumes a cap pause at once.',
    fields: [{ name: 'usd', label: 'Dollars a month', type: 'number', min: 0.5, max: 100, step: '0.5', value: a.spend.cap_is_default ? '' : a.spend.cap_usd }], confirm: 'Save' });
  if (r) act(`${base}/extras-cap`, { usd: r.usd }, 'Cap saved');
}

async function moveToUser(a, base, act) {
  const r = await ask({ title: `Move ${a.slug} back to a user app`, text: 'Every AWS extra is removed: the backend goes back to the shared sandbox role, then the app\'s stack is deleted. Features you switched on stay as they are.', confirm: 'Move back', danger: true });
  if (r) act(`${base}/move-to-user`, {}, 'Moved back to a user app');
}

async function classCap(c, act) {
  const r = await ask({ title: 'Monthly cap for the whole platform', text: 'The most all AWS extras together may cost in a calendar month. At the cap every app\'s extras are paused. Empty = the platform default.',
    fields: [{ name: 'usd', label: 'Dollars a month', type: 'number', min: 1, max: 1000, step: '1', value: c.cap_is_default ? '' : c.cap_usd }], confirm: 'Save' });
  if (r) act('/api/admin/extras/class-cap', { usd: r.usd }, 'Platform cap saved');
}

async function emailSender(data, act) {
  const r = await ask({ title: 'Platform e-mail sender (for the e-mail extra)', text: 'Apps granted "Send e-mail" send only from this address. Verify it (or its domain) in Amazon SES first, in the platform\'s region; a new SES account sends only to verified addresses until AWS grants production access. Empty = e-mail off (only when no app has it).',
    fields: [{ name: 'address', label: 'Sender address', value: data.email_sender || '' }], confirm: 'Save' });
  if (r) act('/api/admin/extras/email-sender', { address: r.address }, r.address ? 'Sender saved' : 'E-mail switched off');
}

/** The teacher adds an extra to a project themselves (their own admin app, or a student's): a request is made and planned, then
 * approved like any other. */
async function addExtra(data, tokens, act) {
  const projects = tokens.filter((t) => t.status !== 'revoked').map((t) => [t.id, `${t.slug}${t.student_name ? ` (${t.student_name})` : ''}`]);
  if (!projects.length) return;
  const caps = [['schedule', 'Timetable (schedule)'], ['queue', 'Message queue'], ['table', 'Database table'], ['bucket', 'File bucket'], ...(data.email_sender ? [['email', 'Send e-mail']] : [])];
  const r = await ask({ title: 'Add an AWS extra to a project', text: 'This makes a request in your name and an AWS plan. It then waits above: look at the plan and approve it. The project needs the backend switched on.',
    fields: [{ name: 'project', label: 'Project', options: projects, value: projects[0][0] }, { name: 'capability', label: 'Extra', options: caps, value: 'table' },
      { name: 'goal', label: 'What it is for (optional)', maxlength: 600 }], confirm: 'Make the plan' });
  if (r) act(`/api/admin/tokens/${r.project}/resource-requests`, { items: [{ capability: r.capability }], justification: { goal: r.goal } }, 'Planned: approve it above when the plan is ready');
}

/** The "Granted AWS extras" part of the Requests tab: the class total, each app, and the latest history lines. */
export function extrasSection(data, act, tokens = []) {
  if (!data || !data.available) return [];
  const c = data.class;
  const head = h('div', { class: 'request' },
    h('div', { class: 'student-main' },
      h('span', { class: 'title' }, 'Granted AWS extras'),
      h('span', { class: 'small muted' }, `${c.month}: about ${usd(c.spend_usd)} of the platform cap ${usd(c.cap_usd)} (${pct(c.spend_usd, c.cap_usd)}%). Measured once a day; at 80% you get an e-mail, at 100% the extras pause.`)),
    h('div', { class: 'btns' },
      h('button', { class: 'small', onclick: () => addExtra(data, tokens, act) }, 'Add an extra…'),
      h('button', { class: 'small', onclick: () => emailSender(data, act) }, data.email_sender ? 'E-mail sender…' : 'Set up e-mail…'),
      h('button', { class: 'small', onclick: () => classCap(c, act) }, 'Platform cap…')));
  const history = data.audit.slice(0, 15).map((e) => h('li', {}, `${date(e.at)} · ${e.slug || 'platform'} · ${e.event}${e.capability ? ` ${e.capability}` : ''}${e.reason ? ` (${e.reason})` : ''} · by ${byLabel(e.by)}`));
  return [head, ...data.apps.map((a) => extrasApp(a, act)),
    history.length ? h('details', { class: 'request' }, h('summary', { class: 'small' }, 'History of AWS extras'), h('ul', { class: 'small', style: 'margin:0;padding-left:18px' }, history)) : null].filter(Boolean);
}
