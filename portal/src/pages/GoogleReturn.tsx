// Back from Google (#/signin): finish the sign-in here, in the new portal, so no classic page shows on the way (decision D4 A).
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loading } from '@/components/ui/states';
import { takeTicket } from '@/lib/copies';
import { finishGoogle, forgetReturn, GoogleReturnError } from '@/lib/google';
import { navigate, SIDE_PATH } from '@/lib/router';
import { setSession } from '@/lib/session';
import { S } from '@/lib/strings';

const G = S.googleReturn;

export function GoogleReturn() {
  const [error, setError] = useState('');
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return; // the code works once (React runs effects twice in development)
    once.current = true;
    const search = location.search;
    forgetReturn();
    finishGoogle(search)
      .then(({ purpose, session }) => {
        // the owner and admins: the admin console; a user: their Google home (My projects), as on the classic page (session-user)
        setSession(purpose === 'admin' ? 'teacher' : 'user', session);
        const ticket = purpose === 'admin' ? takeTicket() : null; // a Copy to dev link was open before the sign-in: go on with it
        if (ticket) navigate('/admin/bring-in', ticket, { replace: true });
        else navigate(purpose === 'admin' ? SIDE_PATH.teacher : SIDE_PATH.student, undefined, { replace: true });
      })
      .catch((e: GoogleReturnError) => setError(e.kind === 'server' ? e.message || S.errors.generic : G[e.kind]));
  }, []);
  if (!error) return <main id="main" className="grid min-h-full place-items-center p-8"><Loading label={G.working} /></main>;
  return (
    <main id="main" className="mx-auto flex min-h-full max-w-sm flex-col justify-center px-4 py-12">
      <Card>
        <CardHeader><CardTitle>{G.title}</CardTitle><CardDescription role="alert">{error}</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Button variant="primary" onClick={() => navigate('/', undefined, { replace: true })}>{G.again}</Button>
        </CardContent>
      </Card>
    </main>
  );
}
