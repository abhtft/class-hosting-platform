// Sign-in with Google (Cognito hosted sign-in, PKCE). The page never sees a Google or Cognito token: it sends the person to the sign-in page
// with a PKCE challenge, comes back with a one-time code, and gives the code and the verifier to the platform, which answers with its own
// session. The same sessionStorage key as the classic page (web/google.js), so a sign-in started on either page can finish here.
// Google's return address is /student.html; for the owner and admins web/portal-switch.js passes the return on to #/signin.
import { api } from './api';

export type GoogleConfig = { enabled?: boolean; host?: string; client_id?: string; redirect_uri?: string; scopes?: string[] };
export type Purpose = 'admin' | 'student' | 'leads'; // leads: a business's own leads screen (#/leads), signed in like a user
type Saved = { verifier: string; state: string; purpose: Purpose };

const KEY = 'google-pkce';
const RETURN_KEYS = ['code', 'state', 'error', 'error_description'];
const b64url = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function readSaved(): Saved | null {
  try { return JSON.parse(sessionStorage.getItem(KEY) || 'null') as Saved | null; } catch { return null; }
}

/** Send the person to Google. */
export async function startGoogle(config: GoogleConfig, purpose: Purpose) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem(KEY, JSON.stringify({ verifier, state, purpose }));
  const query = new URLSearchParams({
    response_type: 'code', client_id: config.client_id ?? '', redirect_uri: config.redirect_uri ?? '',
    scope: (config.scopes ?? []).join(' '), identity_provider: 'Google',
    code_challenge: challenge, code_challenge_method: 'S256', state,
  });
  location.assign(`${config.host}/oauth2/authorize?${query}`);
}

export class GoogleReturnError extends Error {
  kind: 'cancelled' | 'expired' | 'server';
  constructor(kind: 'cancelled' | 'expired' | 'server', message = '') {
    super(message);
    this.kind = kind;
  }
}

/** The return in the address (?code=&state= or ?error=), or null. */
export function googleReturn(search = location.search) {
  const q = new URLSearchParams(search);
  if (!q.has('code') && !q.has('error')) return null;
  return { code: q.get('code') ?? '', state: q.get('state') ?? '', error: q.get('error') ?? '' };
}

/** Take the one-time code out of the address bar, whatever happens next. */
export function forgetReturn() {
  const q = new URLSearchParams(location.search);
  for (const k of RETURN_KEYS) q.delete(k);
  const rest = q.toString();
  history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash);
}

/** Finish an owner's or admin's sign-in: returns the platform session. Throws GoogleReturnError. The code is used once. */
export async function finishGoogle(search = location.search): Promise<{ purpose: Purpose; session: string }> {
  const back = googleReturn(search);
  const saved = readSaved();
  try { sessionStorage.removeItem(KEY); } catch { /* nothing saved */ }
  if (!back || back.error) throw new GoogleReturnError('cancelled');
  if (!saved || saved.state !== back.state) throw new GoogleReturnError('expired');
  const path = saved.purpose === 'admin' ? '/api/teacher/google/login' : '/api/student/google/login';
  try {
    const { session } = await api<{ session: string }>(path, { method: 'POST', body: { code: back.code, verifier: saved.verifier } });
    return { purpose: saved.purpose, session };
  } catch (e) {
    throw new GoogleReturnError('server', (e as Error).message);
  }
}
