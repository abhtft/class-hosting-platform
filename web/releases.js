// Make live and Undo (docs/PREVIEW.md, steps 2 and 4). One section, used in two places:
//   the student's project card when signed in with Google  (base /api/student/google/sites/{id})
//   the teacher's project drawer                            (base /api/admin/tokens/{id})
// The portal token never reaches these routes: an editor's AI can publish previews, only a person makes them live.
import { ask, h, toast } from './common.js';

const when = (s) => (s ? new Date(s * 1000).toLocaleString() : '');
const shown = (url) => String(url || '').replace('https://', '').replace(/\/$/, '');

/** t: the project view (its `release` block). call(path, options): the page's own API call. who: 'student' or 'teacher'. */
export function releaseSection(t, { base, call, reload, who = 'student' }) {
  const r = t.release;
  if (!r || !r.available) return null;
  const post = (path, body, done) => async () => {
    try {
      const out = await call(`${base}${path}`, { method: 'POST', body });
      toast(done);
      await reload(out);
    } catch (e) {
      toast(e.message || 'Something went wrong. Try again.');
    }
  };
  const asks = r.approval_required && who !== 'teacher'; // with teacher approval on, a student's Make live becomes a request
  const makeLive = async () => {
    const parts = Object.keys(r.candidate || {}).join(' and ') || 'preview';
    const yes = asks
      ? await ask({ title: 'Ask your teacher to make it live?', text: `Your teacher sees the ${parts} you are looking at on ${shown(r.preview_url)} now. Nothing changes on the live site until they approve it.`, confirm: 'Ask' })
      : await ask({ title: 'Make the preview live?', text: `Visitors will see the ${parts} you are looking at on ${shown(r.preview_url)}. You can undo this later.`, confirm: 'Make live' });
    if (yes) await post('/live', { confirm: true }, asks ? 'Your teacher has your request' : 'The preview is live now')();
  };
  const approve = async () => {
    const parts = (r.request?.parts || []).join(' and ') || 'preview';
    const yes = await ask({ title: 'Approve and make it live?', text: `Visitors will see the ${parts} the student asked for (as it was when they asked). You can undo this later.`, confirm: 'Approve' });
    if (yes) await post('/live/approve', { confirm: true }, 'Approved: it is live now')();
  };
  const declineIt = async () => {
    const answer = await ask({ title: 'Decline the request?', text: 'The live site stays as it is.', fields: [{ name: 'note', label: 'A note for the student (optional)', maxlength: 300 }], confirm: 'Decline', danger: true });
    if (answer) await post('/live/decline', { note: answer.note || '' }, 'Declined')();
  };
  const approval = async () => {
    const on = !r.approval_required;
    const yes = await ask({
      title: on ? 'Approve every Make live?' : 'Stop approving Make live?',
      text: on ? 'The student\'s Make live then waits in your Inbox until you approve it. Preview first is switched on too.' : 'The student\'s Make live then changes the live site straight away. A request that is waiting stays until you answer it.',
      confirm: on ? 'Turn on' : 'Turn off',
    });
    if (yes) await post('/release-approval', { required: on }, on ? 'You approve this project\'s Make live' : 'Approval is off')();
  };
  const undo = async () => {
    const yes = await ask({ title: 'Go back to the earlier version?', text: 'The live site goes back to the version before the last Make live.', confirm: 'Undo', danger: true });
    if (yes) await post('/live/undo', { confirm: true }, 'The live site is back to the earlier version')();
  };
  const toggle = async () => {
    const on = !r.preview_first;
    const yes = await ask({
      title: on ? 'Go live only from here?' : 'Let the token publish live again?',
      text: on ? 'Publishing from your computer, GitHub or an editor then goes to the preview only. The live site changes only when someone presses Make live here.'
        : 'Publishing with the token then changes the live site straight away again, without a preview.',
      confirm: on ? 'Turn on' : 'Turn off', danger: !on,
    });
    if (yes) await post('/release-mode', { preview_first: on }, on ? 'Preview first is on' : 'Preview first is off')();
  };
  const last = (r.history || [])[0];
  return h('section', { class: 'feature on stack', style: 'gap:6px' },
    who === 'teacher' ? h('h3', {}, 'Preview and live') : h('div', { class: 'small muted' }, 'Preview and live'),
    h('div', { class: 'small' }, 'Preview: ', h('a', { href: r.preview_url, target: '_blank', rel: 'noopener' }, shown(r.preview_url))),
    h('div', { class: 'small muted' }, r.preview_first ? 'Preview first is on: only Make live changes the live site.' : 'Preview first is off: publishing with the token changes the live site.'),
    last ? h('div', { class: 'small muted' }, `Last made live ${when(last.at)}.`) : null,
    r.preview_is_newer ? h('div', { class: 'small' }, 'The preview has changes that are not live yet.') : null,
    r.approval_required ? h('div', { class: 'small muted' }, who === 'teacher' ? 'You approve every Make live of this project.' : 'Your teacher approves each Make live.') : null,
    r.request ? h('div', { class: 'small' }, `${who === 'teacher' ? 'The student asked' : 'You asked'} to make it live on ${when(r.request.at)}${who === 'teacher' ? '.' : '. Waiting for your teacher.'}`) : null,
    r.declined && !r.request && who !== 'teacher' ? h('div', { class: 'small' }, `Your teacher declined the last request${r.declined.note ? `: ${r.declined.note}` : '.'}`) : null,
    who === 'teacher' && r.request ? h('div', { class: 'btns' },
      h('button', { class: 'small primary', type: 'button', onclick: approve }, 'Approve and make live'),
      h('button', { class: 'small', type: 'button', onclick: declineIt }, 'Decline')) : null,
    h('div', { class: 'btns' },
      h('button', { class: 'small primary', type: 'button', disabled: !r.can_make_live, onclick: makeLive }, asks ? (r.request ? 'Ask again' : 'Ask to make live') : 'Make live'),
      h('button', { class: 'small', type: 'button', disabled: !r.can_undo, onclick: undo }, 'Undo'),
      who === 'teacher' || !r.approval_required ? h('button', { class: 'small', type: 'button', onclick: toggle }, r.preview_first ? 'Turn off preview first' : 'Turn on preview first') : null,
      who === 'teacher' ? h('button', { class: 'small', type: 'button', onclick: approval }, r.approval_required ? 'Stop approving Make live' : 'Approve every Make live') : null));
}
