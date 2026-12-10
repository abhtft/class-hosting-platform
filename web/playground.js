// The Playground row on a student's project card (docs/PLAYGROUND.md): connect GitHub once, press one button, and the project has a private repo
// that publishes itself, ready to open in an online AI editor. Nothing here ever holds a token. Names and logins are shown as text, never as HTML.
import { api, ApiError, h, toast } from './common.js';

const go = (path, options) => api(path, { role: 'user', ...options });
export const EDITORS = [['claude', 'Open in Claude Code'], ['codespaces', 'Open in Codespaces'], ['githubdev', 'Open on github.dev']];

/** What the row shows, from the project's playground view and the student's GitHub login. Pure, so it can be tested without a browser. */
export function playgroundPlan(p, github) {
  if (!p || !p.enabled || !p.available) return { kind: 'none' };
  if (p.state === 'archived') return { kind: 'note', text: 'This project’s playground repo is archived (read-only). Ask your teacher if you need it again.' };
  if (p.state === 'released') return { kind: 'note', text: 'This project’s playground repo was handed over and no longer publishes here.' };
  if (!github || !github.available) return { kind: 'note', text: 'The Playground is not ready on this platform yet. Ask your teacher.' };
  if (!github.login) return { kind: 'connect' };
  if (p.state === 'creating') return { kind: 'creating' };
  if (p.state !== 'ready') return { kind: 'make', retry: p.state === 'failed', error: p.error || '' };
  const me = (p.people || {})[github.login];
  if (!me) return { kind: 'join', error: p.error || '' };
  if (me === 'invited') return { kind: 'accept', url: p.invitation_url || p.url };
  return { kind: 'open', repo: p.repo, url: p.url, editors: p.editors || {} };
}

function button(label, work, cls = 'small') {
  const b = h('button', { class: cls, type: 'button', onclick: async () => {
    b.disabled = true;
    try {
      await work();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    }
    b.disabled = false;
  } }, label);
  return b;
}

const link = (href, label, cls = 'btn small') => h('a', { class: cls, href, target: '_blank', rel: 'noopener' }, label);

/** The row itself. `reload` redraws the student's home after a change. */
export function playgroundRow(site, github, reload) {
  const plan = playgroundPlan(site.playground, github);
  if (plan.kind === 'none') return null;
  const base = `/api/student/google/sites/${site.id}/playground`;
  const make = () => go(base, { method: 'POST', body: {} }).then((d) => {
    if (d.playground.state === 'failed') toast(d.playground.error || 'It could not be made. Try again.');
    return reload();
  });
  const head = h('div', { class: 'small muted' }, 'Playground: a ready GitHub repo for this project. Every change merged into main publishes your site.');
  let body;
  if (plan.kind === 'note') body = h('div', { class: 'small muted' }, plan.text);
  else if (plan.kind === 'connect') {
    body = [h('div', { class: 'small' }, 'Connect your GitHub account once (it is free to make one).'),
      h('div', { class: 'btns' }, button('Connect GitHub', async () => { location.assign((await go('/api/student/google/github/start', { method: 'POST', body: {} })).url); }, 'small primary'))];
  } else if (plan.kind === 'creating') {
    body = [h('div', { class: 'small' }, 'Your playground is being made…'), h('div', { class: 'btns' }, button('Refresh', reload))];
  } else if (plan.kind === 'make') {
    body = [plan.error ? h('div', { class: 'small notice warn' }, plan.error) : null,
      h('div', { class: 'btns' }, button(plan.retry ? 'Try again' : 'Make my playground', make, 'small primary'))];
  } else if (plan.kind === 'join') {
    body = [plan.error ? h('div', { class: 'small notice warn' }, plan.error) : null,
      h('div', { class: 'btns' }, button('Get access to the repo', make, 'small primary'))];
  } else if (plan.kind === 'accept') {
    body = [h('div', { class: 'small' }, 'GitHub sent you an invitation. Accept it once, then come back.'),
      h('div', { class: 'btns' }, link(plan.url, 'Accept the invitation', 'btn small primary'), button('I accepted it', () => go(base).then(reload)))];
  } else {
    body = [h('div', { class: 'btns' }, ...EDITORS.filter(([k]) => plan.editors[k]).map(([k, label], i) => link(plan.editors[k], label, i === 0 ? 'btn small primary' : 'btn small')),
      link(plan.url, 'Repository')),
    h('div', { class: 'small muted' }, `In Claude Code, choose ${plan.repo}. Merge your change into main and the site updates by itself.`)];
  }
  return h('div', { class: 'stack', style: 'gap:6px;border-top:1px solid var(--line,#ddd);padding-top:8px' }, head, body);
}

/** The student's GitHub account, read once per home; null when no project has the Playground (no call at all then). */
export async function loadGitHub(sites) {
  if (!sites.some((s) => s.playground && s.playground.enabled && s.playground.available)) return null;
  try {
    return await go('/api/student/google/github');
  } catch {
    return null;
  }
}
