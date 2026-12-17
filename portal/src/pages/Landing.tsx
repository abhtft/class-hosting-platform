// The first page (decision S21): two clear doors, teacher or student, and the classic pages for anyone who prefers them.
import { ArrowRight, GraduationCap, UserRound } from 'lucide-react';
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

export function Landing() {
  return (
    <div className="min-h-full bg-bg">
      <div className="flex justify-end p-3"><ThemeMenu /></div>
      <main id="main" className="mx-auto flex max-w-xl flex-col gap-8 px-4 pt-10 pb-16">
        <div className="flex flex-col gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-fg" aria-hidden="true">CP</span>
          <h1 className="m-0 text-3xl font-semibold tracking-tight">{S.landing.title}</h1>
          <p className="m-0 text-muted">{S.landing.lede}</p>
        </div>
        <div className="flex flex-col gap-3">
          <Door href="#/teacher" icon={<GraduationCap />} title={S.landing.teacher} hint={S.landing.teacherHint} />
          <Door href="#/student" icon={<UserRound />} title={S.landing.student} hint={S.landing.studentHint} />
        </div>
        <p className="m-0 text-sm text-muted">
          {S.landing.classic} <a className="text-fg" href="../teacher.html?portal=classic">{S.landing.classicTeacher}</a> · <a className="text-fg" href="../student.html?portal=classic">{S.landing.classicStudent}</a>
        </p>
      </main>
    </div>
  );
}
