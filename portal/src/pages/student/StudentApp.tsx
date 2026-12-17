// The student side. Until the native workspace lands (step 6), the whole classic student page shows inside the new shell,
// including its own sign-in (token or Google), so nothing a student can do today is lost.
import { LayoutDashboard } from 'lucide-react';
import { useCallback } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { LegacyFrame } from '@/components/shell/LegacyFrame';
import { navigate } from '@/lib/router';
import { setSession } from '@/lib/session';
import { S } from '@/lib/strings';

export function StudentApp() {
  const signOut = useCallback(() => { setSession('student', null); navigate('/'); }, []);
  return (
    <AppShell side="student" items={[{ key: 'overview', label: S.studentNav.overview, icon: <LayoutDashboard />, path: '/student' }]} active="overview" title={S.app.student} onSignOut={signOut} classicHref="../student.html?classic">
      <LegacyFrame target={{ page: 'student', embed: 'all' }} title={S.app.student} />
    </AppShell>
  );
}
