// The student sign-in: the token the teacher gave. Google sign-in stays on the classic page, which signs the student in for this tab too
// (the same session keys), so coming back here afterwards opens the workspace.
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { GUIDE } from '@/lib/brand';
import { setSession } from '@/lib/session';
import { signInWithToken } from '@/lib/student';
import { S, VERBS } from '@/lib/strings';

const L = S.student.login;

export function StudentLogin() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <Label>{L.token}<Input name="token" autoComplete="off" spellCheck={false} required /></Label>
            {error ? <p className="m-0 text-sm text-danger" role="alert">{error}</p> : null}
            <Button variant="primary" type="submit" disabled={busy}>{busy ? S.login.signingIn : VERBS.signIn}</Button>
          </form>
          <div className="mt-5 flex flex-col gap-2 border-t border-border pt-4">
            <Button asChild variant="outline"><a href="../student.html?classic">{L.google}</a></Button>
            <p className="m-0 text-xs text-muted">{L.googleHint}</p>
            <div className="flex flex-wrap justify-between gap-2 text-sm"><a href="#/" className="text-muted">← {S.app.name}</a><a href={GUIDE} className="text-muted">{S.shell.guide}</a></div>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
