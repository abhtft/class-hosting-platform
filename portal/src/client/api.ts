// The client app's own calls and sign-in: Google through the platform's sign-in (PKCE), then a "client" session that opens /api/client/*
// and nothing else. Google returns to the portal's /student.html, which hands the answer back here (web/portal-switch.js).
const KEY_PKCE = 'leads-pkce';
const KEY_SESSION = 'leads-client-session';

/** The API's address: this page's own, or deploy.<domain> when this page is clients.<domain> (or leads.<domain>, published by hand before). */
export function apiBase(host: string) {
  const m = /^(?:clients|leads)\.([a-z0-9.-]+)$/.exec(String(host || '').toLowerCase());
  return m ? `https://deploy.${m[1]}` : '';
}

let session: string | null = null;
let onSignedOut = () => {};
export const whenSignedOut = (fn: () => void) => { onSignedOut = fn; };

export function signOut() {
  session = null;
  try { localStorage.removeItem(KEY_SESSION); } catch { /* private window */ }
  onSignedOut();
}

/** The person presses Sign out: the test chats kept on this device go too (an expired session keeps them). */
export function leave() {
  try { Object.keys(localStorage).filter((k) => k.startsWith('leads-chat:')).forEach((k) => localStorage.removeItem(k)); } catch { /* private window */ }
  signOut();
}

/** The server's refusal, with its status, so a screen can tell "access ended" from a passing fault. */
export class Refused extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
export const isRefusal = (e: unknown) => e instanceof Refused && (e.status === 403 || e.status === 404);

let onRefused = () => {};
/** Told after a refused request other than the lead list itself, so the screen can read the list again and see whether access ended. */
export const whenRefused = (fn: () => void) => { onRefused = fn; };

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (session) headers.authorization = `Bearer ${session}`;
  const res = await fetch(apiBase(location.hostname) + path, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit' });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { signOut(); throw new Error('Please sign in again.'); }
  if (!res.ok) {
    const refused = new Refused((data as { error?: string }).error || 'Something went wrong. Try again.', res.status);
    if (isRefusal(refused) && !path.startsWith('/api/client/leads?')) onRefused();
    throw refused;
  }
  return data as T;
}

const b64url = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function startGoogle() {
  const cfg = await call<{ enabled: boolean; host: string; client_id: string; redirect_uri: string; scopes?: string[] }>('/api/client/login/config');
  if (!cfg.enabled) throw new Error('Sign-in is not set up yet. Ask Margdarshak.');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  // Where Google's return is handed back to (web/portal-switch.js): c clients.<domain>, d leads.<domain>, p this portal
  const where = !apiBase(location.hostname) ? 'p' : location.hostname.startsWith('leads.') ? 'd' : 'c';
  const state = `leads-${where}-${b64url(crypto.getRandomValues(new Uint8Array(16)))}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(KEY_PKCE, JSON.stringify({ verifier, state }));
  const q = new URLSearchParams({ response_type: 'code', client_id: cfg.client_id, redirect_uri: cfg.redirect_uri, scope: (cfg.scopes || []).join(' '),
    identity_provider: 'Google', code_challenge: b64url(digest), code_challenge_method: 'S256', state });
  location.assign(`${cfg.host}/oauth2/authorize?${q.toString()}`);
}

/** Finishes a Google return in the address (once, then takes it out of the address bar) or restores a saved session. True when signed in. */
async function restore(): Promise<boolean> {
  const q = new URLSearchParams(location.search);
  if (q.has('code') || q.has('error')) {
    let saved: { verifier: string; state: string } | null = null;
    try { saved = JSON.parse(sessionStorage.getItem(KEY_PKCE) || 'null'); sessionStorage.removeItem(KEY_PKCE); } catch { saved = null; }
    history.replaceState(null, '', location.pathname);
    if (q.has('error')) throw new Error('Sign-in was cancelled.');
    if (!saved || saved.state !== q.get('state')) throw new Error('That sign-in had expired. Please try again.');
    const s = await call<{ session: string; expires_at: number }>('/api/client/login', { code: q.get('code'), verifier: saved.verifier });
    session = s.session;
    try { localStorage.setItem(KEY_SESSION, JSON.stringify({ session: s.session, expires_at: s.expires_at })); } catch { /* private window */ }
    return true;
  }
  try {
    const s = JSON.parse(localStorage.getItem(KEY_SESSION) || 'null');
    if (s?.session && s.expires_at > Date.now() / 1000 + 60) session = s.session;
  } catch { /* nothing saved */ }
  // The portal's "I am a client" door: straight on to Google. The mark is taken out first, so Back from Google shows the sign-in card.
  if (location.hash === '#start') {
    history.replaceState(null, '', location.pathname);
    if (!session) await startGoogle();
  }
  return !!session;
}

let restoring: Promise<boolean> | null = null;
export const restoreOnce = () => (restoring ??= restore());
