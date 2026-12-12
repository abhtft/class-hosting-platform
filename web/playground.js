// The Playground row on a student's project card (docs/PLAYGROUND.md): connect GitHub once, press one button, and the project has a private repo
// that publishes itself, ready to open in an online AI editor. Nothing here ever holds a token. Names and logins are shown as text, never as HTML.
import { api, ApiError, fill, h, toast } from './common.js';

const go = (path, options) => api(path, { role: 'user', ...options });
export const EDITORS = [['claude', 'Open in Claude Code'], ['codespaces', 'Open in Codespaces'], ['githubdev', 'Open on github.dev']];

/** What the row shows, from the project's playground view and the student's GitHub login. Pure, so it can be tested without a browser. */
export function playgroundPlan(p, github) {
  if (!p || !p.available) return { kind: 'none' };
  // Off for this project: a short hint, but only once the teacher really stored the GitHub App (otherwise every card would say "ask your teacher").
  if (!p.enabled) return github && github.available ? { kind: 'off' } : { kind: 'none' };
  if (p.state === 'archived') return { kind: 'note', text: 'This project’s playground repo is archived (read-only). Ask your teacher if you need it again.' };
  if (p.state === 'released') return { kind: 'note', text: 'This project’s playground repo was handed over and no longer publishes here.' };
  if (!github || !github.available) {
    return { kind: 'note', text: 'Your teacher switched the Playground on for this project, but the class GitHub App is not connected to the platform yet. Nothing to do on your side: ask your teacher to finish the Playground setup, then reload this page.' };
  }
  if (!github.login) return { kind: 'connect' };
  if (p.state === 'creating') return { kind: 'creating' };
  if (p.state !== 'ready') return { kind: 'make', retry: p.state === 'failed', error: p.error || '' };
  const me = (p.people || {})[github.login];
  if (!me) return { kind: 'join', error: p.error || '' };
  if (me === 'invited') return { kind: 'accept', url: p.invitation_url || p.url };
  return { kind: 'open', repo: p.repo, url: p.url, editors: p.editors || {}, login: github.login };
}

/** The help under the editor buttons: the repo is private, so it opens only for the connected GitHub account, and only in Claude Code
 * (not a normal Claude chat, which cannot reach a private repo). Pure, so the wording is tested. */
export function openHelp(plan) {
  const org = String(plan.repo || '').split('/')[0];
  const lines = [`The repo ${plan.repo} is private: it opens only when you are signed in to GitHub as ${plan.login}.`];
  if (plan.editors && plan.editors.claude) {
    lines.push(`Use Claude Code (claude.ai/code), not a normal Claude chat, and pick ${plan.repo} there. If it is not in Claude Code's list, ask your teacher to add the Claude GitHub App to ${org} (All repositories).`);
  }
  lines.push('Merge your change into main and the site updates by itself. If GitHub says Not Found, press Check my access.');
  return lines;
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
  if (plan.kind === 'off') {
    return h('div', { class: 'small muted', style: 'border-top:1px solid var(--line,#ddd);padding-top:8px' },
      'Playground (a ready GitHub repo for this project) is off. Ask your teacher if you would like it.');
  }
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
    ...openHelp(plan).map((line) => h('div', { class: 'small muted' }, line)),
    h('div', { class: 'btns' }, button('Check my access', async () => {
      const d = await go(`${base}/check`, { method: 'POST', body: {} });
      toast(d.playground.message || 'Checked.');
      await reload();
    }))];
  }
  return h('div', { class: 'stack', style: 'gap:6px;border-top:1px solid var(--line,#ddd);padding-top:8px' }, head, body, accountLine(github, reload));
}

/** "GitHub: connected as ann-gh", with a way to switch accounts. Shown under every Playground row once the student connected. */
export function accountLine(github, reload) {
  if (!github || !github.login) return null;
  return h('div', { class: 'small muted', style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
    h('span', {}, `GitHub: connected as ${github.login}`),
    button('Use another account', async () => {
      await go('/api/student/google/github/disconnect', { method: 'POST', body: {} });
      toast('GitHub account disconnected. Press Connect GitHub to use another one.');
      await reload();
    }));
}

/** After GitHub sends the student back (github.html -> student.html?github=connected): one toast, and the flag leaves the address bar. */
export function githubReturnNotice(search = typeof location !== 'undefined' ? location.search : '', forget = () => history.replaceState(null, '', location.pathname), say = toast) {
  if (new URLSearchParams(search).get('github') !== 'connected') return false;
  forget();
  say('GitHub connected. You can now make your playground.');
  return true;
}

/** What the project page (a token session, or "Open" from the projects page) shows about the Playground. Pure. The token session cannot
 * connect GitHub or make the repo (that needs the Google sign-in, which knows who the person is), so it shows the state, the editor links
 * when the repo is ready, and where to go for everything else. */
export function projectPagePlan(p, { fromProjects = false } = {}) {
  if (!p || !p.available || !p.enabled) return { kind: 'none' };
  const where = fromProjects ? 'Go back to My projects (button at the top) to do it.' : 'Sign in with Google on the start page, then use the project’s card to do it.';
  if (p.state === 'archived') return { kind: 'note', text: 'This project’s playground repo is archived (read-only). Ask your teacher if you need it again.' };
  if (p.state === 'released') return { kind: 'note', text: 'This project’s playground repo was handed over and no longer publishes here.' };
  if (p.state === 'ready' && p.repo) return { kind: 'open', repo: p.repo, url: p.url, editors: p.editors || {}, where };
  if (p.state === 'failed') return { kind: 'note', text: `Making the playground stopped: ${p.error || 'GitHub did not answer'}. Press Try again on the project’s card. ${where}` };
  if (p.state === 'creating') return { kind: 'note', text: 'Your playground is being made. Reload in a few seconds.' };
  if (p.google_people === 0) return { kind: 'note', text: 'Your teacher switched the Playground on, but nobody on this project has signed in with Google yet, and the Playground needs that. Ask your teacher to add your Google address to this project (People), then sign in with Google on the start page.' };
  return { kind: 'note', text: `Your teacher switched the Playground on: connect GitHub and press Make my playground. ${where}` };
}

/** The Playground card on the project page. `box` is #playground. */
export function renderPlaygroundCard(box, token, { fromProjects = false } = {}) {
  if (!box) return;
  const plan = projectPagePlan(token && token.playground, { fromProjects });
  box.classList.toggle('hidden', plan.kind === 'none');
  if (plan.kind === 'none') return;
  const head = h('div', { class: 'card-head' }, h('h2', {}, 'Playground'), h('span', { class: 'muted' }, 'A ready GitHub repo for this project'));
  let body;
  if (plan.kind === 'note') body = h('div', { class: 'small' }, plan.text);
  else {
    body = [h('div', { class: 'small' }, 'Repo ', h('strong', {}, plan.repo), '. Every change merged into main publishes this site.'),
      h('div', { class: 'btns' }, ...EDITORS.filter(([k]) => plan.editors[k]).map(([k, label], i) => link(plan.editors[k], label, i === 0 ? 'btn small primary' : 'btn small')),
        link(plan.url, 'Repository'), plan.url ? link(`${plan.url}/actions`, 'Deploy runs') : null),
      h('div', { class: 'small muted' }, `The repo is private. If GitHub says the page is not found: you have not accepted the invitation yet, you are signed in to GitHub as another account, or you have not connected GitHub. A normal Claude chat cannot open it; use Claude Code (claude.ai/code). To check and fix your access, press Check my access on the project’s card. ${plan.where}`)];
  }
  fill(box, head, body);
}

/** The student's GitHub account, read once per home; null when the platform has no Playground parameter (no call at all then). */
export async function loadGitHub(sites) {
  if (!sites.some((s) => s.playground && s.playground.available)) return null; // the platform has no Playground at all: no call
  try {
    return await go('/api/student/google/github');
  } catch {
    return null;
  }
}
