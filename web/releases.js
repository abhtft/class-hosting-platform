// Make live and Undo (docs/PREVIEW.md, step 2). One section, used in two places:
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
  const makeLive = async () => {
    const parts = Object.keys(r.candidate || {}).join(' and ') || 'preview';
    const yes = await ask({ title: 'Make the preview live?', text: `Visitors will see the ${parts} you are looking at on ${shown(r.preview_url)}. You can undo this later.`, confirm: 'Make live' });
    if (yes) await post('/live', { confirm: true }, 'The preview is live now')();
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
    h('div', { class: 'btns' },
      h('button', { class: 'small primary', type: 'button', disabled: !r.can_make_live, onclick: makeLive }, 'Make live'),
      h('button', { class: 'small', type: 'button', disabled: !r.can_undo, onclick: undo }, 'Undo'),
      h('button', { class: 'small', type: 'button', onclick: toggle }, r.preview_first ? 'Turn off preview first' : 'Turn on preview first')));
}
