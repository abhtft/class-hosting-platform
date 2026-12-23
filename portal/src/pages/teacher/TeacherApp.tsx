// The admin console (the owner's and admins' side; code names keep "teacher"): sidebar sections Home, Inbox, Projects, Leads, Insights, Library, Settings (decision 4).
// Every screen is native since retiring the classic portal.
import { BarChart3, BookOpen, FolderKanban, Home, Inbox, Settings, Users } from 'lucide-react';
import { lazy, Suspense, useCallback, useMemo } from 'react';
import { AppShell, type NavItem } from '@/components/shell/AppShell';
import { useCommands } from '@/lib/commands';
import { rememberTicket } from '@/lib/copies';
import { navigate, useRoute } from '@/lib/router';
import { setSession, useSession } from '@/lib/session';
import { S } from '@/lib/strings';
import { TeacherContext, countsFrom, useTeacherResource, type StaffInfo } from '@/lib/teacher-data';
import { TeacherLogin } from '../TeacherLogin';
import { Loading } from '@/components/ui/states';

// Screens with charts load on first visit, so the first page stays small (decision 13)
const HomePage = lazy(() => import('./home/HomePage').then((m) => ({ default: m.HomePage })));
const InboxPage = lazy(() => import('./inbox/InboxPage').then((m) => ({ default: m.InboxPage })));
const ProjectsPage = lazy(() => import('./projects/ProjectsPage').then((m) => ({ default: m.ProjectsPage })));
const LibraryPage = lazy(() => import('./library/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const InsightsPage = lazy(() => import('./insights/InsightsPage').then((m) => ({ default: m.InsightsPage })));
const SettingsPage = lazy(() => import('./settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const BringInPage = lazy(() => import('./bring-in/BringInPage').then((m) => ({ default: m.BringInPage })));
const LeadsPage = lazy(() => import('./leads/LeadsPage').then((m) => ({ default: m.LeadsPage })));
import { NotFound } from '../NotFound';

// Who is signed in, as the sidebar shows it: Owner, or Admin with the address (business rename: owner, admin and user).
function accountLabel(staff?: StaffInfo) {
  if (staff?.role === 'admin') return staff.name ? `${S.app.admin} · ${staff.name}` : S.app.admin;
  return S.app.owner;
}

const SECTIONS = ['home', 'inbox', 'projects', 'leads', 'insights', 'library', 'settings', 'bring-in'] as const; // bring-in has no menu entry: Copy to dev on the other platform opens it

function TeacherSignedIn() {
  const route = useRoute();
  const data = useTeacherResource();
  const section = (route.parts[1] ?? 'home') as (typeof SECTIONS)[number];
  const counts = countsFrom(data.data);
  const signOut = useCallback(() => { setSession('teacher', null); navigate('/'); }, []);

  const items: NavItem[] = useMemo(() => [
    { key: 'home', label: S.teacherNav.home, icon: <Home />, path: '/admin', shortcut: 'h' },
    { key: 'inbox', label: S.teacherNav.inbox, icon: <Inbox />, path: '/admin/inbox', badge: counts.requests || undefined, shortcut: 'i' },
    { key: 'projects', label: S.teacherNav.projects, icon: <FolderKanban />, path: '/admin/projects', shortcut: 'p' },
    { key: 'leads', label: S.teacherNav.leads, icon: <Users />, path: '/admin/leads', shortcut: 'l' },
    { key: 'insights', label: S.teacherNav.insights, icon: <BarChart3 />, path: '/admin/insights', shortcut: 'n' },
    { key: 'library', label: S.teacherNav.library, icon: <BookOpen />, path: '/admin/library' },
    { key: 'settings', label: S.teacherNav.settings, icon: <Settings />, path: '/admin/settings', shortcut: 's' },
  ], [counts.requests]);

  useCommands('teacher-projects', (data.data?.tokens ?? []).map((t) => ({
    id: `project:${t.id}`, group: 'projects' as const, label: t.student_name || t.slug, hint: t.slug, run: () => navigate(`/admin/projects/${t.id}`),
  })), [data.data?.tokens]);

  const page = (() => {
    switch (section) {
      case 'home':
        return <HomePage />;
      case 'inbox':
        return <InboxPage />;
      case 'projects':
        return <ProjectsPage />;
      case 'leads':
        return <LeadsPage />;
      case 'insights':
        return <InsightsPage />;
      case 'library':
        return <LibraryPage />;
      case 'settings':
        return <SettingsPage />;
      case 'bring-in':
        return <BringInPage />;
      default:
        return <NotFound />;
    }
  })();

  const title = items.find((i) => i.key === section)?.label ?? S.app.name;
  return (
    <TeacherContext.Provider value={data}>
      <AppShell side="teacher" items={items} active={section} title={title} account={accountLabel(data.data?.staff)} onSignOut={signOut}>
        <Suspense fallback={<Loading />}>{page}</Suspense>
      </AppShell>
    </TeacherContext.Provider>
  );
}

export function TeacherApp() {
  const session = useSession('teacher');
  const route = useRoute();
  if (!session && route.parts[1] === 'bring-in' && route.query.get('code')) rememberTicket({ from: route.query.get('from') ?? '', code: route.query.get('code') ?? '' }); // for the way back from Google
  return session ? <TeacherSignedIn /> : <TeacherLogin />;
}
