// The owner's Admins tab in the classic teacher page (docs/ADMINS.md): the owner e-mail first, then up to 5 admin e-mails, and the activity record.
// Adding, removing or changing the owner e-mail is two steps: a confirm dialog that says what an admin can and cannot do, then the owner's
// password, which the server turns into a 5-minute pass for that one change. Nothing here is shown to an admin: the server answers 403 anyway.
import { ask, date, h, toast } from './common.js';

const CAN = 'An admin signs in with Google and can see and work every project, request, lead and Inbox item: extend, take offline or online, Make live and Undo, accept or decline requests, reply to feedback.';
const CANNOT = 'Only you (the owner) can revoke a project, show a student’s token, open a project as the student, clear storage, knowledge or traces, export data, forget leads, change Google sign-in rules, AWS extras caps, the worker, or the admins list.';
export const OWNER_ONLY_TABS = ['google', 'worker', 'exports'];

export function createAdminsTab({ call, render }) {
  let me = null; // {role, name, enabled}
  let data = null; // the owner's list
  let activity = null; // {entries, next}
  let busy = '';

  async function whoAmI() {
    try { me = await call('/api/admin/staff/me'); } catch { me = { role: 'owner', enabled: false }; }
    return me;
  }

  async function load() {
    if (!me) await whoAmI();
    if (!me.enabled || me.role !== 'owner') return render();
    try {
      [data, activity] = await Promise.all([call('/api/admin/staff'), call('/api/admin/staff/activity?limit=50')]);
    } catch (e) {
      data = { failed: e.message };
    }
    render();
  }

  async function more() {
    if (!activity?.next) return;
    const page = await call(`/api/admin/staff/activity?limit=50&before=${encodeURIComponent(activity.next)}`);
    activity = { entries: [...activity.entries, ...page.entries], next: page.next };
    render();
  }

  /** Confirm, then the password, then the change itself with the pass. */
  async function change(action, target, path, body, { title, text, confirm, danger = false, done }) {
    const yes = await ask({ title, text, confirm, danger });
    if (!yes) return;
    const pw = await ask({ title: 'Type your owner password', text: 'Your password confirms this one change. It works for 5 minutes.', confirm: 'Confirm',
      fields: [{ name: 'password', label: 'Password', type: 'password', required: true }] });
    if (!pw) return;
    busy = action;
    render();
    try {
      const { pass } = await call('/api/admin/staff/pass', { method: 'POST', body: { password: pw.password, action, target } });
      data = await call(path, { method: 'POST', body: { ...body, pass } });
      activity = await call('/api/admin/staff/activity?limit=50');
      toast(done);
    } catch (e) {
      toast(e.message);
    }
    busy = '';
    render();
  }

  async function add() {
    const a = await ask({ title: 'Add an admin', text: 'Type the Google e-mail address of the person. They sign in on the teacher sign-in page with Sign in with Google (admins).', confirm: 'Next',
      fields: [{ name: 'email', label: 'Google e-mail address', type: 'email', required: true }] });
    const email = a?.email.trim().toLowerCase();
    if (!email) return;
    await change('add', email, '/api/admin/staff/admins', { email }, {
      title: `Add ${email} as an admin?`, text: `${CAN} ${CANNOT}`, confirm: 'Add admin', done: `${email} is an admin. Tell them to sign in with Google.`,
    });
  }

  async function remove(email) {
    await change('remove', email, '/api/admin/staff/admins/remove', { email }, {
      title: `Remove ${email}?`, text: 'Their access ends at their next click. Their entries in the activity record stay.', confirm: 'Remove admin', danger: true,
      done: `${email} is no longer an admin.`,
    });
  }

  async function setOwner() {
    const a = await ask({ title: 'Your owner e-mail', text: 'This Google address signs in straight into your owner view. Your password login stays as the backup, and adding or removing an admin still needs the password.', confirm: 'Next',
      fields: [{ name: 'email', label: 'Your Google e-mail address', type: 'email', required: true, value: data?.owner?.email || '' }] });
    const email = a?.email.trim().toLowerCase();
    if (!email) return;
    await change('owner', email, '/api/admin/staff/owner', { email, portal_url: location.origin }, {
      title: `Use ${email} as the owner e-mail?`, text: 'Anyone who can sign in to this Google account gets full control of the teacher portal.', confirm: 'Use this address',
      done: 'Owner e-mail saved.',
    });
  }

  const when = (t) => (t ? date(t) : 'not yet');
  const line = (...kids) => h('div', { class: 'row', style: 'display:flex;gap:12px;align-items:center;justify-content:space-between' }, ...kids);
  const grow = (...kids) => h('div', { style: 'flex:1;min-width:0' }, ...kids);

  function view() {
    if (!me) return [h('div', { class: 'empty' }, 'Loading…')];
    if (!me.enabled) return [h('div', { class: 'empty' }, 'Admins are not switched on for this platform. Ask whoever runs the install to set StaffEnabled to true.')];
    if (me.role !== 'owner') return [h('div', { class: 'empty' }, 'Only the owner manages admins.')];
    if (!data) return [h('div', { class: 'empty' }, 'Loading…')];
    if (data.failed) return [h('div', { class: 'error' }, data.failed)];
    const rows = [
      line(grow(h('strong', {}, 'Admins'),
        h('div', { class: 'small muted' }, `Your owner e-mail first, then up to ${data.max_admins} admins who sign in with Google.`)),
      h('button', { class: 'primary small', disabled: busy || data.admins.length >= data.max_admins ? true : null, onclick: add }, 'Add admin')),
      line(grow(h('strong', {}, data.owner?.email || 'No owner e-mail yet'), ' ', h('span', { class: 'pill' }, 'Owner'),
        h('div', { class: 'small muted' }, data.owner ? `Set ${date(data.owner.set_at)}. Can sign in with Google.` : 'Your password login is the owner. Add your Google address to sign in with one tap.')),
      h('button', { class: 'small', disabled: busy ? true : null, onclick: setOwner }, data.owner ? 'Change' : 'Set owner e-mail')),
      ...data.admins.map((a) => line(grow(h('strong', {}, a.email), ' ', h('span', { class: 'pill' }, 'Admin'),
        h('div', { class: 'small muted' }, `Added ${date(a.added_at)}. Last sign-in ${when(a.last_signin_at)}.`)),
      h('button', { class: 'small danger', disabled: busy ? true : null, onclick: () => remove(a.email) }, 'Remove'))),
    ];
    if (!data.admins.length) rows.push(h('div', { class: 'empty' }, 'No admins yet.'));
    if (!data.google_ready) rows.push(h('div', { class: 'small muted' }, 'Sign in with Google is not set up yet: setting your owner e-mail sets it up.'));
    rows.push(line(h('div', {}, h('strong', {}, 'Activity'), h('span', { class: 'small muted' }, ' Every change by you or an admin, newest first.'))));
    for (const e of activity?.entries || []) {
      rows.push(line(h('div', { class: 'small' }, h('span', { class: 'muted' }, date(e.at)), ' ', h('strong', {}, e.by === 'owner' ? 'You' : e.who), ' ', e.action, e.target ? ` (${e.target})` : '')));
    }
    if (activity && !activity.entries.length) rows.push(h('div', { class: 'empty' }, 'Nothing yet.'));
    if (activity?.next) rows.push(h('button', { class: 'small', onclick: more }, 'Show older'));
    return rows;
  }

  return { load, view, whoAmI, isAdmin: () => me?.role === 'admin', enabled: () => !!me?.enabled };
}
