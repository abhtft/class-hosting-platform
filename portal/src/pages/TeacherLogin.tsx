import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import { startGoogle, type GoogleConfig } from '@/lib/google';
import { GUIDE } from '@/lib/brand';
import { setSession } from '@/lib/session';
import { S, VERBS } from '@/lib/strings';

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
              <Button type="button" variant="outline" onClick={() => startGoogle(google, 'admin').catch(() => setError(S.login.adminGoogleError))}>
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
