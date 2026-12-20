// The user sign-in: Google (when the owner turned it on: My projects) or the token an admin gave (one project's workspace).
// Google returns to /student.html, and web/portal-switch.js passes the return on to #/signin, which finishes it here (phase 2).
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import { startGoogle, type GoogleConfig } from '@/lib/google';
import { GUIDE } from '@/lib/brand';
import { setSession } from '@/lib/session';
import { signInWithToken } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';

const L = S.student.login;

export function StudentLogin() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState<GoogleConfig | null>(null);
  useEffect(() => {
    let alive = true;
    api<GoogleConfig>('/api/student/google/config').then((c) => { if (alive && c?.enabled) setGoogle(c); }).catch(() => { /* Google is optional */ });
    return () => { alive = false; };
  }, []);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const token = String(new FormData(e.currentTarget).get('token') || '').trim();
    setBusy(true);
    setError('');
    try {
      const { session } = await signInWithToken(token);
      setSession('student', session);
    } catch (err) {
      setError((err as Error).message || L.wrong);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main id="main" className="mx-auto flex min-h-full max-w-sm flex-col justify-center px-4 py-12">
      <Card>
        <CardHeader><CardTitle>{L.title}</CardTitle><CardDescription>{L.tokenHint}</CardDescription></CardHeader>
        <CardContent>
          {google ? (
            <div className="mb-5 flex flex-col gap-2 border-b border-border pb-4">
              <Button variant="primary" onClick={() => startGoogle(google, 'student').catch(() => setError(L.googleError))}>{L.google}</Button>
              <p className="m-0 text-xs text-muted">{L.googleHint}</p>
              <p className="m-0 text-xs text-muted">{L.or}</p>
            </div>
          ) : null}
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <Label>{L.token}<Input name="token" autoComplete="off" spellCheck={false} required /></Label>
            {error ? <p className="m-0 text-sm text-danger" role="alert">{error}</p> : null}
            <Button variant={google ? 'outline' : 'primary'} type="submit" disabled={busy}>{busy ? S.login.signingIn : VERBS.signIn}</Button>
            <div className="flex flex-wrap justify-between gap-2 text-sm"><a href="#/" className="text-muted">← {S.app.name}</a><a href={GUIDE} className="text-muted">{S.shell.guide}</a></div>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
