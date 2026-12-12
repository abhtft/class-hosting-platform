// The Playground in the teacher's project drawer (docs/PLAYGROUND.md): the switch, the repo and its people, and archive / unarchive / hand over /
// delete. The setup state (is the GitHub App stored and reachable) is read once from GET /api/admin/playground. Nothing here shows a secret.
import { ask, copyText, h, toast } from './common.js';

let setup = null;
let loading = null;

/** Read the setup once; `then` redraws the drawer when it arrives. */
export function loadSetup(call, then) {
  if (setup || loading) return;
  loading = call('/api/admin/playground').then((data) => { setup = data; then(); }).catch(() => { setup = { available: false, configured: false, failed: true }; then(); })
    .finally(() => { loading = null; });
}

export function setupText(s) {
  if (!s) return 'Checking the GitHub App…';
  if (s.failed) return 'The setup could not be read. Reload the page.';
  if (!s.available) {
    return s.portal_url ? 'Not set up yet: store the GitHub App with  node admin.mjs github-setup …  (see the Playground guide).'
      : 'Not set up yet: turn Google sign-in on first (the portal needs its own address), then store the GitHub App.';
  }
  return `GitHub organisation ${s.org}. The App's callback URL must be ${s.callback_url}`;
}

const STATES = { off: 'no repo yet', creating: 'being made', ready: 'ready', failed: 'failed', archived: 'archived (read-only)', released: 'handed over' };

export function playgroundFeature(t, { live, call, reload, redraw, feature }) {
  loadSetup(call, redraw);
  const p = t.playground || { enabled: false, state: 'off', people: {} };
  const post = async (path, body, message) => {
    try {
      const data = await call(`/api/admin/tokens/${t.id}/playground${path}`, { method: 'POST', body });
      toast(message);
      await reload();
      return data;
    } catch (e) {
      toast(e.message);
      return null;
    }
  };
  const btn = (label, fn, cls = '') => h('button', { class: `small ${cls}`, onclick: fn }, label);
  const people = Object.entries(p.people || {});
  const hint = !setup?.available ? setupText(setup)
    : p.enabled ? `Repo: ${p.repo || STATES[p.state] || p.state}` : 'The student gets a private GitHub repo that publishes this site, with nothing to set up';
  const body = [
    h('div', { class: 'small muted' }, setupText(setup)),
    p.google_people === 0 ? h('div', { class: 'small notice warn' }, 'Nobody on this project has signed in with Google yet. The Playground is used from the student’s Google projects page, so add their Google address under People first; a token-only project cannot use it.') : null,
    h('dl', { class: 'facts' },
      h('dt', {}, 'State'), h('dd', {}, STATES[p.state] || p.state),
      p.repo ? [h('dt', {}, 'Repo'), h('dd', {}, h('a', { href: p.url, target: '_blank', rel: 'noopener' }, p.repo))] : null,
      people.length ? [h('dt', {}, 'People'), h('dd', {}, people.map(([login, state]) => `${login} (${state === 'in' ? 'has access' : 'invited'})`).join(', '))] : null,
      p.error ? [h('dt', {}, 'Last problem'), h('dd', {}, p.error)] : null),
    p.repo ? h('div', { class: 'btns' },
      p.state === 'ready' ? btn('Archive', () => post('/archive', {}, 'Archived: the repo is read-only and stops publishing')) : null,
      p.state === 'archived' && live ? btn('Unarchive', () => post('/unarchive', {}, 'Unarchived: the repo publishes again')) : null,
      ['ready', 'archived'].includes(p.state) ? btn('Hand over…', () => handOver(t, post)) : null,
      btn('Delete repo…', () => deleteRepo(t, post), 'danger')) : null,
  ];
  return feature({ title: 'Playground', hint, on: !!p.enabled, disabled: !live, onToggle: () => post('', { enabled: !p.enabled }, p.enabled ? `Playground off for ${t.slug}: its repo stops publishing (the repo is kept)` : `Playground on for ${t.slug}`), body });
}

async function handOver(t, post) {
  const yes = await ask({ title: `Hand over ${t.playground.repo}?`, text: 'The repo stops publishing to this project and the platform stops looking after it. GitHub does not let the platform move it, so you then transfer it to the student on GitHub: Settings, Danger zone, Transfer. The student keeps all their code.', confirm: 'Hand over' });
  if (!yes) return;
  const data = await post('/release', {}, 'Handed over. Now transfer it on GitHub.');
  if (data?.transfer_url) {
    copyText(data.transfer_url);
    window.open(data.transfer_url, '_blank', 'noopener');
  }
}

async function deleteRepo(t, post) {
  const r = await ask({ title: `Delete ${t.playground.repo}`, text: 'This deletes the repo on GitHub with all its code and history. It cannot be undone here. The project and its site stay. Archive is the safe choice.',
    fields: [{ name: 'confirm', label: `Type “${t.slug}” to confirm`, required: true, placeholder: t.slug, maxlength: 40 }], confirm: 'Delete', danger: true });
  if (!r) return;
  await post('/delete', { confirm: r.confirm.trim() }, 'The repo was deleted');
}
