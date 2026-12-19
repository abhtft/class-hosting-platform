import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import { GUIDE } from '@/lib/brand';
import { setSession } from '@/lib/session';
import { S, VERBS } from '@/lib/strings';

type GoogleConfig = { enabled?: boolean; host?: string; client_id?: string; redirect_uri?: string; scopes?: string[] };
const b64url = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function startAdminGoogle(config: GoogleConfig) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem('google-pkce', JSON.stringify({ verifier, state, purpose: 'admin' }));
  const query = new URLSearchParams({
    response_type: 'code', client_id: config.client_id ?? '', redirect_uri: config.redirect_uri ?? '',
    scope: (config.scopes ?? []).join(' '), identity_provider: 'Google',
    code_challenge: challenge, code_challenge_method: 'S256', state,
  });
  location.assign(`${config.host}/oauth2/authorize?${query}`);
}

export function TeacherLogin() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState<GoogleConfig | null>(null);

  useEffect(() => {
    let alive = true;
    api<GoogleConfig>('/api/teacher/google/config').then((c) => { if (alive && c?.enabled) setGoogle(c); }).catch(() => { /* optional */ });
    return () => { alive = false; };
  }, []);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { session } = await api<{ session: string }>('/api/teacher/login', { method: 'POST', body: { username: form.get('username'), password: form.get('password') } });
      setSession('teacher', session);
    } catch (err) {
      setError((err as Error).message || S.login.wrong);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main id="main" className="mx-auto flex min-h-full max-w-sm flex-col justify-center px-4 py-12">
      <Card>
        <CardHeader><CardTitle>{S.login.teacherTitle}</CardTitle></CardHeader>
        <CardContent>
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <Label>{S.login.username}<Input name="username" autoComplete="username" required /></Label>
            <Label>{S.login.password}<Input name="password" type="password" autoComplete="current-password" required /></Label>
            {error ? <p className="m-0 text-sm text-danger" role="alert">{error}</p> : null}
            <Button variant="primary" type="submit" disabled={busy}>{busy ? S.login.signingIn : VERBS.signIn}</Button>
            {google ? (
              <Button type="button" variant="outline" onClick={() => startAdminGoogle(google).catch(() => setError(S.login.adminGoogleError))}>
                {S.login.adminGoogle}
              </Button>
            ) : null}
            <div className="flex flex-wrap justify-between gap-2 text-sm"><a href="#/" className="text-muted">← {S.app.name}</a><a href={GUIDE} className="text-muted">{S.shell.guide}</a></div>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
