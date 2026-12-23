// The owner's User view: the real workspace in its own tab with a one-hour session for one project (docs/notes/TEACHER-STUDENT-VIEW-PLAN.md).
// The session goes to the new tab by postMessage, never in an address, and only to this origin. The new tab says when it is ready.
import { api } from './api';
import { S } from './strings';
import { toast } from './toast';

type Handoff = { win: Window; session: string; token: unknown };
let waiting: Handoff[] = [];
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin || event.data?.type !== 'student-preview-ready') return;
    const found = waiting.find((p) => p.win === event.source);
    if (!found) return;
    waiting = waiting.filter((p) => p !== found);
    found.win.postMessage({ type: 'student-preview-session', session: found.session, token: found.token }, location.origin);
  });
}

export async function openUserView(t: { id: string; status: string }) {
  if (t.status === 'revoked') { toast(S.details.userView.revoked); return; }
  listen();
  // opened inside the click itself, so the browser does not treat it as an unasked popup; the session is fetched afterwards
  const win = window.open('about:blank', '_blank');
  if (!win) { toast(S.details.userView.popup, { tone: 'danger' }); return; }
  try {
    const { session, token } = await api<{ session: string; token: unknown }>(`/api/admin/tokens/${t.id}/student-session`, { method: 'POST', body: {}, role: 'teacher' });
    waiting = [...waiting.filter((p) => !p.win.closed), { win, session, token }];
    // `open` is new for every press: a tab that already holds another project's view (its storage is copied to the new tab) waits for this one
    const open = Math.random().toString(36).slice(2, 12);
    win.location.href = new URL(`index.html#/workspace?preview=1&open=${open}`, location.href).href;
  } catch (e) {
    win.close();
    toast((e as Error).message, { tone: 'danger' });
  }
}
