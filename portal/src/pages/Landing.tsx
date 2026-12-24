// The first page (decision S21): clear doors for who runs the platform, who builds on it, and a business that only follows its leads. The
// last goes to the client app (/leads.html), which starts Google sign-in at once for #start.
import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Briefcase, GraduationCap, UserRound } from 'lucide-react';
import { GUIDE, LOGO } from '@/lib/brand';
import { S } from '@/lib/strings';
import { ThemeMenu } from '@/components/shell/ThemeMenu';

function Door({ href, icon, title, hint }: { href: string; icon: React.ReactNode; title: string; hint: string }) {
  return (
    <a href={href} className="group flex items-start gap-4 rounded-lg border border-border bg-surface p-5 text-fg no-underline shadow-sm transition-colors hover:bg-surface-2">
      <span className="grid size-10 shrink-0 place-items-center rounded-md bg-surface-2 text-fg [&_svg]:size-5" aria-hidden="true">{icon}</span>
      <span className="flex-1">
        <span className="flex items-center gap-2 text-base font-semibold">{title}<ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" /></span>
        <span className="mt-1 block text-sm text-muted">{hint}</span>
      </span>
    </a>
  );
}

/** The client door: the app's own address when portal-publish put it there (client-app.json), else this portal's copy. */
function useClientDoor() {
  const [href, setHref] = useState('../leads.html#start');
  useEffect(() => {
    let alive = true;
    fetch('../client-app.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && typeof d?.url === 'string' && d.url.startsWith('https://clients.')) setHref(`${d.url}#start`); })
      .catch(() => { /* not published: the portal's copy */ });
    return () => { alive = false; };
  }, []);
  return href;
}

export function Landing() {
  const clientDoor = useClientDoor();
  return (
    <div className="min-h-full bg-bg">
      <div className="flex justify-end p-3"><ThemeMenu /></div>
      <main id="main" className="mx-auto flex max-w-xl flex-col gap-8 px-4 pt-10 pb-16">
        <div className="flex flex-col gap-3">
          <img src={LOGO} alt="" aria-hidden="true" className="size-10" />
          <h1 className="m-0 text-3xl font-semibold tracking-tight">{S.landing.title}</h1>
          <p className="m-0 text-muted">{S.landing.lede}</p>
        </div>
        <div className="flex flex-col gap-3">
          <Door href="#/admin" icon={<GraduationCap />} title={S.landing.teacher} hint={S.landing.teacherHint} />
          <Door href="#/workspace" icon={<UserRound />} title={S.landing.student} hint={S.landing.studentHint} />
          <Door href={clientDoor} icon={<Briefcase />} title={S.landing.client} hint={S.landing.clientHint} />
        </div>
        <a href={GUIDE} className="flex items-start gap-3 text-sm text-muted no-underline hover:text-fg">
          <BookOpen className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span><span className="font-medium text-fg">{S.landing.guide}</span><span className="block">{S.landing.guideHint}</span></span>
        </a>
      </main>
    </div>
  );
}
