// The student workspace (decision 6): Overview, Publish, Leads and feedback, Settings. The sign-in is the token; Google sign-in and
// the teacher's student view stay on the classic page. Cards without a native version (upload, GitHub, domain, backend, playground,
// settings) show the classic card in a frame, so nothing a student can do today is lost.
import { LayoutDashboard, Settings, UploadCloud, Users } from 'lucide-react';
import { lazy, Suspense, useCallback, useMemo } from 'react';
import { AppShell, PageHeader, type NavItem } from '@/components/shell/AppShell';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { ErrorState, Loading } from '@/components/ui/states';
import { navigate, useRoute } from '@/lib/router';
import { setSession, useSession } from '@/lib/session';
import { StudentContext, useStudentResource, type StudentToken } from '@/lib/student';
import { S } from '@/lib/strings';
import { NotFound } from '../NotFound';
import { StudentLogin } from './StudentLogin';

const OverviewPage = lazy(() => import('./OverviewPage').then((m) => ({ default: m.OverviewPage })));
const PublishPage = lazy(() => import('./PublishPage').then((m) => ({ default: m.PublishPage })));
const StudentLeadsPage = lazy(() => import('./LeadsPage').then((m) => ({ default: m.StudentLeadsPage })));

const SECTIONS = ['overview', 'publish', 'leads', 'settings'] as const;

function SettingsPage() {
  return (
    <>
      <PageHeader title={S.studentNav.settings} description={S.student.settings.description} />
      <LegacyFrame target={{ page: 'student', embed: 'settings,domain,backend,playground' }} title={S.studentNav.settings} />
    </>
  );
}

function Page({ section, t }: { section: string; t: StudentToken }) {
  switch (section) {
    case 'overview': return <OverviewPage t={t} />;
    case 'publish': return <PublishPage t={t} />;
    case 'leads': return <StudentLeadsPage t={t} />;
    case 'settings': return <SettingsPage />;
    default: return <NotFound />;
  }
}

function StudentSignedIn() {
  const route = useRoute();
  const res = useStudentResource();
  const section = route.parts[1] ?? 'overview';
  const signOut = useCallback(() => { setSession('student', null); navigate('/'); }, []);
  const items: NavItem[] = useMemo(() => [
    { key: 'overview', label: S.studentNav.overview, icon: <LayoutDashboard />, path: '/workspace', shortcut: 'o' },
    { key: 'publish', label: S.studentNav.publish, icon: <UploadCloud />, path: '/workspace/publish', shortcut: 'u' },
    { key: 'leads', label: S.studentNav.leads, icon: <Users />, path: '/workspace/leads', shortcut: 'l' },
    { key: 'settings', label: S.studentNav.settings, icon: <Settings />, path: '/workspace/settings', shortcut: 's' },
  ], []);
  const t = res.data;
  return (
    <StudentContext.Provider value={res}>
      <AppShell side="student" items={items} active={(SECTIONS as readonly string[]).includes(section) ? section : ''} title={S.app.student}
        account={t ? t.student_name || t.slug : undefined} onSignOut={signOut} classicHref="../student.html?portal=classic">
        {res.error && !t ? <ErrorState error={res.error} onRetry={res.reload} />
          : !t ? <Loading />
          : <Suspense fallback={<Loading />}><Page section={section} t={t} /></Suspense>}
      </AppShell>
    </StudentContext.Provider>
  );
}

export function StudentApp() {
  const session = useSession('student');
  return session ? <StudentSignedIn /> : <StudentLogin />;
}
