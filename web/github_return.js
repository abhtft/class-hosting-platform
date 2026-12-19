// GitHub sends the user back here after the Playground's sign-in (docs/PLAYGROUND.md). The one-time code goes to the platform, which keeps only the
// GitHub login and id. The code never stays in the address bar, and the page goes back to My projects in the new portal.
import { api } from './common.js';

const message = (text) => { document.getElementById('github-message').textContent = text; };

export async function finishGitHub(search, { call = api, go = (url) => location.replace(url), forget = () => history.replaceState(null, '', location.pathname) } = {}) {
  const query = new URLSearchParams(search);
  forget();
  if (query.has('error')) return { ok: false, text: 'GitHub sign-in was cancelled. Go back to your projects and press Connect GitHub again.' };
  if (!query.get('code') || !query.get('state')) return { ok: false, text: 'This page is only used while connecting GitHub. Go back to your projects.' };
  try {
    const data = await call('/api/student/google/github/finish', { method: 'POST', role: 'user', body: { code: query.get('code'), state: query.get('state') } });
    go('app/index.html#/workspace/projects?github=connected');
    return { ok: true, text: `Connected as ${data.login}. Taking you back…` };
  } catch (e) {
    return { ok: false, text: `${e.message || 'The GitHub sign-in could not be finished.'} Go back to your projects and try again.` };
  }
}

if (typeof document !== 'undefined' && document.getElementById('github-message')) {
  finishGitHub(location.search).then((r) => message(r.text));
}
