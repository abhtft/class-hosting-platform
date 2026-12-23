// The user side (decision 6): a project's workspace (Overview, Publish, Leads and feedback, Settings), signed in with its token or opened
// from My projects, the user's Google home. The owner's user view opens here too (#/workspace?preview=1, the session comes by message from
// the admin console's tab). Every card is native; no classic page is framed on this side.
import { FolderOpen, LayoutDashboard, Settings, UploadCloud, Users } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, PageHeader, type NavItem } from '@/components/shell/AppShell';
import { ErrorState, Loading } from '@/components/ui/states';
import { navigate, setQuery, useRoute } from '@/lib/router';
import { toast } from '@/lib/toast';
import { getSession, setSession, useSession } from '@/lib/session';
import { isPreviewTab, PREVIEW_KEY, PREVIEW_OPEN_KEY, StudentContext, useStudent, useStudentResource, type StudentToken } from '@/lib/student';
import { S } from '@/lib/strings';
import { NotFound } from '../NotFound';
import { MyProjects } from './MyProjects';
import { PlaygroundCard } from './publish/PlaygroundCard';
import { BackendCard } from './settings/BackendCard';
import { DomainCard } from './settings/DomainCard';
import { LimitsCard } from './settings/LimitsCard';
import { StudentLogin } from './StudentLogin';

const OverviewPage = lazy(() => import('./OverviewPage').then((m) => ({ default: m.OverviewPage })));
const PublishPage = lazy(() => import('./PublishPage').then((m) => ({ default: m.PublishPage })));
const StudentLeadsPage = lazy(() => import('./LeadsPage').then((m) => ({ default: m.StudentLeadsPage })));

const SECTIONS = ['overview', 'publish', 'leads', 'settings'] as const;

function SettingsPage({ t }: { t: StudentToken }) {
  const student = useStudent();
  const setRef = useRef(student.set);
  setRef.current = student.set;
  const onToken = useCallback((next: StudentToken) => setRef.current(next), []); // stable, so the cards' status polls keep their timers
  return (
    <>
      <PageHeader title={S.studentNav.settings} description={S.student.settings.description} />
      <div className="flex flex-col gap-4">
        <DomainCard t={t} onToken={onToken} />
        <BackendCard t={t} onToken={onToken} />
        <PlaygroundCard t={t} />
        <LimitsCard t={t} onToken={onToken} />
      </div>
    </>
  );
}

function Page({ section, t }: { section: string; t: StudentToken }) {
  switch (section) {
    case 'overview': return <OverviewPage t={t} />;
    case 'publish': return <PublishPage t={t} />;
    case 'leads': return <StudentLeadsPage t={t} />;
    case 'settings': return <SettingsPage t={t} />;
    default: return <NotFound />;
  }
}

const PROJECTS: NavItem = { key: 'projects', label: S.student.myProjects, icon: <FolderOpen />, path: '/workspace/projects' };

/** The owner's user view: the admin console's tab sends this project's session by message (same origin, from the tab that opened this one). */
function PreviewGate({ open }: { open: string }) {
  const [note, setNote] = useState(S.student.preview.waiting);
  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) { setNote(S.student.preview.noOpener); return; }
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== opener || e.data?.type !== 'student-preview-session') return;
      try { sessionStorage.setItem(PREVIEW_KEY, '1'); sessionStorage.setItem(PREVIEW_OPEN_KEY, open); } catch { /* the banner shows while the address says preview */ }
      setSession('student', String(e.data.session));
    };
    window.addEventListener('message', onMessage);
    opener.postMessage({ type: 'student-preview-ready' }, location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, [open]);
  return <main id="main" className="grid min-h-full place-items-center p-8"><Loading label={note} /></main>;
}

/** A user signed in with Google and no project open: My projects. */
function GoogleHome() {
  const route = useRoute();
  const githubBack = route.query.get('github') === 'connected';
  useEffect(() => { // back from GitHub (web/github_return.js): one notice, and the flag leaves the address bar
    if (!githubBack) return;
    toast(S.student.home.githubConnected, { tone: 'success' });
    setQuery({ github: undefined });
  }, [githubBack]);
  const signOut = useCallback(() => { setSession('student', null); setSession('user', null); navigate('/'); }, []);
  return (
    <AppShell side="student" items={[PROJECTS]} active="projects" title={S.app.student} onSignOut={signOut}>
      <MyProjects />
    </AppShell>
  );
}

function StudentSignedIn({ google, preview }: { google: boolean; preview: boolean }) {
  const route = useRoute();
  const res = useStudentResource();
  const section = route.parts[1] ?? 'overview';
  const signOut = useCallback(() => {
    setSession('student', null);
    if (preview) { window.close(); return; } // the owner's own session lives in another tab and is untouched
    setSession('user', null);
    navigate('/');
  }, [preview]);
  const items: NavItem[] = useMemo(() => [
    ...(google && !preview ? [PROJECTS] : []),
    { key: 'overview', label: S.studentNav.overview, icon: <LayoutDashboard />, path: '/workspace', shortcut: 'o' },
    { key: 'publish', label: S.studentNav.publish, icon: <UploadCloud />, path: '/workspace/publish', shortcut: 'u' },
    { key: 'leads', label: S.studentNav.leads, icon: <Users />, path: '/workspace/leads', shortcut: 'l' },
    { key: 'settings', label: S.studentNav.settings, icon: <Settings />, path: '/workspace/settings', shortcut: 's' },
  ], [google, preview]);
  const t = res.data;
  return (
    <StudentContext.Provider value={res}>
      <AppShell side="student" items={items} active={(SECTIONS as readonly string[]).includes(section) ? section : ''} title={S.app.student}
        account={t ? t.student_name || t.slug : undefined} onSignOut={signOut}>
        {preview && t ? <p className="m-0 mb-4 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" role="status">{S.student.preview.banner(t.student_name || t.slug || '')}</p> : null}
        {res.error && !t ? <ErrorState error={res.error} onRetry={res.reload} />
          : !t ? <Loading />
          : <Suspense fallback={<Loading />}><Page section={section} t={t} /></Suspense>}
      </AppShell>
    </StudentContext.Provider>
  );
}

const openedView = () => { try { return sessionStorage.getItem(PREVIEW_OPEN_KEY); } catch { return null; } };

export function StudentApp() {
  const student = useSession('student');
  const user = useSession('user');
  const route = useRoute();
  const preview = route.query.get('preview') === '1' || isPreviewTab();
  // a fresh User view press: the session of the project opened before (copied into this tab) must not show, so wait for the new one
  const opening = route.query.get('open') ?? '';
  const waiting = Boolean(opening) && Boolean(window.opener) && openedView() !== opening;
  if (preview && (!student || waiting)) return getSession('teacher') || window.opener ? <PreviewGate open={opening} /> : <StudentLogin />;
  if (user && (!student || route.parts[1] === 'projects')) return <GoogleHome />;
  if (student) return <StudentSignedIn google={Boolean(user)} preview={preview} />;
  return <StudentLogin />;
}
